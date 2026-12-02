//! Implementação de `RailwayGateway`: paginação das conexões e mapeamento dos tipos
//! gerados por `graphql_client` para o domínio.

use application::railway::{
    AccountInfo, BillingPeriod, BucketKeys, DatabaseReset, RailwayBucket, RailwayEnvironment,
    RailwayError, RailwayGateway, RailwayProject, RailwayProjectDetail, RailwayResult,
    RailwayService, RailwayServiceImage, RailwayServiceInstance, RailwayToken, RateLimitStatus,
    RotationProgress, SecretValue, ServiceUsage, VariableMap, WorkspaceInfo,
};
use async_trait::async_trait;
use domain::costs::{UsageAmount, UsageMeasure};
use domain::deployment::{Deployment, DeploymentStatus};
use domain::ids::{
    RailwayBucketId, RailwayDeploymentId, RailwayEnvironmentId, RailwayProjectId, RailwayServiceId,
    RailwayWorkspaceId,
};
use domain::logs::{LogLine, LogQuery, LogSeverity};
use domain::power::{DeploymentRecord, StopMechanism, restart_source};
use domain::state::InstanceSnapshot;

use super::ops;
use super::transport::Transport;

/// Itens por página nas conexões do Railway.
const PAGE_SIZE: i64 = 50;
/// Deployments do histórico consultados para escolher de onde reiniciar.
const HISTORY_SIZE: i64 = 50;
/// Deployments consultados para saber se uma falha "mais recente" é antiga.
const STALE_CHECK_SIZE: i64 = 10;
/// Proteção contra cursores que nunca terminam.
const MAX_PAGES: usize = 200;

#[derive(Clone)]
pub struct RailwayClient {
    transport: Transport,
}

impl RailwayClient {
    pub fn new(transport: Transport) -> Self {
        Self { transport }
    }

    /// Histórico de deployments do serviço no ambiente (inclui `REMOVED`), do mais novo
    /// para o mais antigo segundo a API, com data de criação e se é um `redeploy`.
    async fn history(
        &self,
        token: &RailwayToken,
        environment: &RailwayEnvironmentId,
        service: &RailwayServiceId,
        first: i64,
    ) -> RailwayResult<Vec<DeploymentRecord>> {
        let vars = ops::deployments::Variables {
            input: ops::deployments::DeploymentListInput {
                environment_id: Some(environment.to_string()),
                service_id: Some(service.to_string()),
                project_id: None,
                status: None,
                include_deleted: None,
            },
            first,
        };
        let data = self
            .transport
            .execute::<ops::Deployments>(token, vars)
            .await?;
        data.deployments
            .edges
            .into_iter()
            .map(|e| {
                let node = e.node;
                let created_at = chrono::DateTime::parse_from_rfc3339(&node.created_at)
                    .ok()
                    .map(|d| d.to_utc());
                let is_redeploy = node
                    .meta
                    .as_ref()
                    .and_then(|m| m.get("reason"))
                    .and_then(|r| r.as_str())
                    == Some("redeploy");
                Ok(DeploymentRecord {
                    deployment: deployment_from_list(node.deployment_fields)?,
                    created_at,
                    is_redeploy,
                })
            })
            .collect()
    }

    /// `latestDeployment` omite os `REMOVED` e pode apontar para uma falha antiga.
    /// Sem deployment ativo e com uma falha como "mais recente", confere o histórico:
    /// se existir deployment mais novo que a falha (ex.: o que acabou de ser
    /// desligado), ele passa a ser o mais recente e a instância aparece desligada.
    async fn correct_stale_failure(
        &self,
        token: &RailwayToken,
        mut instance: RailwayServiceInstance,
    ) -> RailwayResult<RailwayServiceInstance> {
        let snapshot = &instance.snapshot;
        let Some(latest) = snapshot.latest.as_ref() else {
            return Ok(instance);
        };
        if snapshot.deleted || !snapshot.active.is_empty() || !latest.status.is_failure() {
            return Ok(instance);
        }
        let history = self
            .history(
                token,
                &instance.environment_id,
                &instance.service_id,
                STALE_CHECK_SIZE,
            )
            .await?;
        let failure_at = history
            .iter()
            .find(|r| r.deployment.id == latest.id)
            .and_then(|r| r.created_at);
        let newest = history
            .iter()
            .enumerate()
            .max_by_key(|(index, r)| (r.created_at, std::cmp::Reverse(*index)))
            .map(|(_, r)| r);
        if let Some(newest) = newest
            && newest.deployment.id != latest.id
            && (failure_at.is_none() || newest.created_at > failure_at)
        {
            instance.snapshot.latest = Some(newest.deployment.clone());
        }
        Ok(instance)
    }
}

fn parse_id<T>(
    value: &str,
    parse: fn(&str) -> Result<T, domain::ids::InvalidId>,
) -> RailwayResult<T> {
    parse(value).map_err(|e| RailwayError::Unknown(format!("ID inesperado do Railway: {e}")))
}

/// `NotFound` vira `None`: o recurso deixou de existir ou não é acessível.
/// Converte as linhas do Railway: descarta datas ilegíveis, normaliza a severidade e
/// ordena por horário (estável, preservando a ordem de linhas simultâneas).
fn log_lines(raw: impl Iterator<Item = (String, Option<String>, String)>) -> Vec<LogLine> {
    let mut lines: Vec<LogLine> = raw
        .filter_map(|(timestamp, severity, message)| {
            let timestamp = chrono::DateTime::parse_from_rfc3339(&timestamp)
                .ok()?
                .to_utc();
            Some(LogLine {
                timestamp,
                severity: severity.as_deref().and_then(LogSeverity::parse),
                message,
            })
        })
        .collect();
    lines.sort_by_key(|l| l.timestamp);
    lines
}

fn optional<T>(result: RailwayResult<T>) -> RailwayResult<Option<T>> {
    match result {
        Ok(value) => Ok(Some(value)),
        Err(RailwayError::NotFound(_)) => Ok(None),
        Err(err) => Err(err),
    }
}

/// Percorre todas as páginas de uma conexão.
async fn paginate<T, F, Fut>(mut fetch: F) -> RailwayResult<Vec<T>>
where
    F: FnMut(Option<String>) -> Fut,
    Fut: Future<Output = RailwayResult<(Vec<T>, bool, Option<String>)>>,
{
    let mut items = Vec::new();
    let mut after = None;
    for _ in 0..MAX_PAGES {
        let (page, has_next, cursor) = fetch(after.take()).await?;
        items.extend(page);
        match (has_next, cursor) {
            (true, Some(cursor)) => after = Some(cursor),
            _ => return Ok(items),
        }
    }
    Err(RailwayError::Unknown(
        "paginação excedeu o limite de páginas".into(),
    ))
}

/// Gera a conversão do enum `MetricMeasurement` de um módulo gerado. Medidas que não
/// pedimos (ou que o Railway venha a acrescentar) viram `None` e são ignoradas.
macro_rules! measure_mapper {
    ($fn:ident, $module:ident) => {
        fn $fn(m: &ops::$module::MetricMeasurement) -> Option<UsageMeasure> {
            use ops::$module::MetricMeasurement as M;
            match m {
                M::CPU_USAGE => Some(UsageMeasure::Cpu),
                M::MEMORY_USAGE_GB => Some(UsageMeasure::Memory),
                M::NETWORK_TX_GB => Some(UsageMeasure::NetworkEgress),
                M::DISK_USAGE_GB => Some(UsageMeasure::Disk),
                M::BACKUP_USAGE_GB => Some(UsageMeasure::Backup),
                other => {
                    tracing::warn!(measurement = ?other, "medida de uso inesperada do Railway");
                    None
                }
            }
        }
    };
}

measure_mapper!(measure_from_usage, project_usage);
measure_mapper!(measure_from_estimate, estimated_usage);

/// Mutation que responde `false`: o Railway não aplicou a alteração.
fn accepted(ok: bool, what: &str) -> RailwayResult<()> {
    if ok {
        Ok(())
    } else {
        Err(RailwayError::Unknown(format!("o Railway recusou {what}")))
    }
}

/// O par de chaves mais recente (o Railway pode listar mais de um por bucket).
fn newest_keys(keys: impl Iterator<Item = (String, String, String)>) -> Option<BucketKeys> {
    keys.max_by(|a, b| a.2.cmp(&b.2))
        .map(|(access_key_id, secret_access_key, _)| BucketKeys {
            access_key_id: SecretValue::new(access_key_id),
            secret_access_key: SecretValue::new(secret_access_key),
        })
}

fn parse_instant(value: &str) -> RailwayResult<chrono::DateTime<chrono::Utc>> {
    chrono::DateTime::parse_from_rfc3339(value)
        .map(|d| d.to_utc())
        .map_err(|_| RailwayError::Unknown(format!("data inesperada do Railway: {value}")))
}

/// Gera o mapeamento do fragmento `DeploymentFields` de um módulo gerado.
macro_rules! deployment_mapper {
    ($fn:ident, $module:ident) => {
        fn $fn(d: ops::$module::DeploymentFields) -> RailwayResult<Deployment> {
            use ops::$module::DeploymentStatus as S;
            let status = match d.status {
                S::BUILDING => DeploymentStatus::Building,
                S::CRASHED => DeploymentStatus::Crashed,
                S::DEPLOYING => DeploymentStatus::Deploying,
                S::FAILED => DeploymentStatus::Failed,
                S::INITIALIZING => DeploymentStatus::Initializing,
                S::NEEDS_APPROVAL => DeploymentStatus::NeedsApproval,
                S::QUEUED => DeploymentStatus::Queued,
                S::REMOVED => DeploymentStatus::Removed,
                S::REMOVING => DeploymentStatus::Removing,
                S::SKIPPED => DeploymentStatus::Skipped,
                S::SLEEPING => DeploymentStatus::Sleeping,
                S::SUCCESS => DeploymentStatus::Success,
                S::WAITING => DeploymentStatus::Waiting,
                S::Other(other) => {
                    return Err(RailwayError::Unknown(format!(
                        "status de deployment desconhecido: {other}"
                    )));
                }
            };
            Ok(Deployment {
                id: parse_id(&d.id, RailwayDeploymentId::parse)?,
                status,
                can_redeploy: d.can_redeploy,
                stopped: d.deployment_stopped,
            })
        }
    };
}

/// Gera o mapeamento do fragmento `InstanceFields` de um módulo gerado.
macro_rules! instance_mapper {
    ($fn:ident, $module:ident, $deployment:ident) => {
        fn $fn(i: ops::$module::InstanceFields) -> RailwayResult<RailwayServiceInstance> {
            Ok(RailwayServiceInstance {
                service_id: parse_id(&i.service_id, RailwayServiceId::parse)?,
                service_name: i.service_name,
                environment_id: parse_id(&i.environment_id, RailwayEnvironmentId::parse)?,
                custom_domains: i
                    .domains
                    .custom_domains
                    .into_iter()
                    .map(|d| d.domain)
                    .collect(),
                snapshot: InstanceSnapshot {
                    deleted: i.deleted_at.is_some(),
                    latest: i.latest_deployment.map($deployment).transpose()?,
                    active: i
                        .active_deployments
                        .into_iter()
                        .map($deployment)
                        .collect::<RailwayResult<_>>()?,
                },
            })
        }
    };
}

deployment_mapper!(deployment_from_env, environment_instances);
deployment_mapper!(deployment_from_instance, service_instance);
deployment_mapper!(deployment_from_query, deployment);
deployment_mapper!(deployment_from_redeploy, deployment_redeploy);
deployment_mapper!(deployment_from_list, deployments);
instance_mapper!(
    instance_from_env,
    environment_instances,
    deployment_from_env
);
instance_mapper!(
    instance_from_query,
    service_instance,
    deployment_from_instance
);

#[async_trait]
impl RailwayGateway for RailwayClient {
    async fn me(&self, token: &RailwayToken) -> RailwayResult<AccountInfo> {
        let data = self
            .transport
            .execute::<ops::Me>(token, ops::me::Variables)
            .await?;
        let workspaces = data
            .me
            .workspaces
            .into_iter()
            .map(|w| {
                Ok(WorkspaceInfo {
                    id: parse_id(&w.id, RailwayWorkspaceId::parse)?,
                    name: w.name,
                })
            })
            .collect::<RailwayResult<_>>()?;
        Ok(AccountInfo {
            name: data.me.name,
            email: data.me.email,
            workspaces,
        })
    }

    async fn workspace(
        &self,
        token: &RailwayToken,
        id: &RailwayWorkspaceId,
    ) -> RailwayResult<WorkspaceInfo> {
        let vars = ops::workspace::Variables {
            workspace_id: id.to_string(),
        };
        let data = self
            .transport
            .execute::<ops::Workspace>(token, vars)
            .await?;
        Ok(WorkspaceInfo {
            id: parse_id(&data.workspace.id, RailwayWorkspaceId::parse)?,
            name: data.workspace.name,
        })
    }

    async fn list_projects(
        &self,
        token: &RailwayToken,
        workspace: Option<&RailwayWorkspaceId>,
    ) -> RailwayResult<Vec<RailwayProject>> {
        let workspace_id = workspace.map(ToString::to_string);
        paginate(|after| {
            let vars = ops::projects::Variables {
                workspace_id: workspace_id.clone(),
                first: PAGE_SIZE,
                after,
            };
            async move {
                let conn = self
                    .transport
                    .execute::<ops::Projects>(token, vars)
                    .await?
                    .projects;
                let page = conn
                    .edges
                    .into_iter()
                    .map(|e| e.node)
                    .filter(|p| p.deleted_at.is_none())
                    .map(|p| {
                        Ok(RailwayProject {
                            id: parse_id(&p.id, RailwayProjectId::parse)?,
                            name: p.name,
                            description: p.description,
                            workspace_id: p
                                .workspace_id
                                .as_deref()
                                .map(|w| parse_id(w, RailwayWorkspaceId::parse))
                                .transpose()?,
                        })
                    })
                    .collect::<RailwayResult<Vec<_>>>()?;
                Ok((
                    page,
                    conn.page_info.has_next_page,
                    conn.page_info.end_cursor,
                ))
            }
        })
        .await
    }

    async fn get_project(
        &self,
        token: &RailwayToken,
        id: &RailwayProjectId,
    ) -> RailwayResult<Option<RailwayProjectDetail>> {
        let vars = ops::project::Variables { id: id.to_string() };
        let Some(data) = optional(self.transport.execute::<ops::Project>(token, vars).await)?
        else {
            return Ok(None);
        };
        let p = data.project;
        if p.deleted_at.is_some() {
            return Ok(None);
        }
        let project = RailwayProject {
            id: parse_id(&p.id, RailwayProjectId::parse)?,
            name: p.name,
            description: p.description,
            workspace_id: p
                .workspace_id
                .as_deref()
                .map(|w| parse_id(w, RailwayWorkspaceId::parse))
                .transpose()?,
        };

        let environments = paginate(|after| {
            let vars = ops::project_environments::Variables {
                id: id.to_string(),
                first: PAGE_SIZE,
                after,
            };
            async move {
                let conn = self
                    .transport
                    .execute::<ops::ProjectEnvironments>(token, vars)
                    .await?
                    .project
                    .environments;
                let page = conn
                    .edges
                    .into_iter()
                    .map(|e| e.node)
                    .filter(|e| e.deleted_at.is_none())
                    .map(|e| {
                        Ok(RailwayEnvironment {
                            id: parse_id(&e.id, RailwayEnvironmentId::parse)?,
                            name: e.name,
                            is_ephemeral: e.is_ephemeral,
                        })
                    })
                    .collect::<RailwayResult<Vec<_>>>()?;
                Ok((
                    page,
                    conn.page_info.has_next_page,
                    conn.page_info.end_cursor,
                ))
            }
        })
        .await?;

        let services = paginate(|after| {
            let vars = ops::project_services::Variables {
                id: id.to_string(),
                first: PAGE_SIZE,
                after,
            };
            async move {
                let conn = self
                    .transport
                    .execute::<ops::ProjectServices>(token, vars)
                    .await?
                    .project
                    .services;
                let page = conn
                    .edges
                    .into_iter()
                    .map(|e| e.node)
                    .filter(|s| s.deleted_at.is_none())
                    .map(|s| {
                        Ok(RailwayService {
                            id: parse_id(&s.id, RailwayServiceId::parse)?,
                            name: s.name,
                        })
                    })
                    .collect::<RailwayResult<Vec<_>>>()?;
                Ok((
                    page,
                    conn.page_info.has_next_page,
                    conn.page_info.end_cursor,
                ))
            }
        })
        .await?;

        Ok(Some(RailwayProjectDetail {
            project,
            environments,
            services,
        }))
    }

    async fn list_service_instances(
        &self,
        token: &RailwayToken,
        environment: &RailwayEnvironmentId,
    ) -> RailwayResult<Option<Vec<RailwayServiceInstance>>> {
        let result = paginate(|after| {
            let vars = ops::environment_instances::Variables {
                id: environment.to_string(),
                first: PAGE_SIZE,
                after,
            };
            async move {
                let env = self
                    .transport
                    .execute::<ops::EnvironmentInstances>(token, vars)
                    .await?
                    .environment;
                if env.deleted_at.is_some() {
                    return Err(RailwayError::NotFound(format!("ambiente {}", env.id)));
                }
                let conn = env.service_instances;
                let page = conn
                    .edges
                    .into_iter()
                    .map(|e| instance_from_env(e.node))
                    .collect::<RailwayResult<Vec<_>>>()?;
                Ok((
                    page,
                    conn.page_info.has_next_page,
                    conn.page_info.end_cursor,
                ))
            }
        })
        .await;
        let Some(instances) = optional(result)? else {
            return Ok(None);
        };
        let mut corrected = Vec::with_capacity(instances.len());
        for instance in instances {
            corrected.push(self.correct_stale_failure(token, instance).await?);
        }
        Ok(Some(corrected))
    }

    async fn get_service_instance(
        &self,
        token: &RailwayToken,
        environment: &RailwayEnvironmentId,
        service: &RailwayServiceId,
    ) -> RailwayResult<Option<RailwayServiceInstance>> {
        let vars = ops::service_instance::Variables {
            environment_id: environment.to_string(),
            service_id: service.to_string(),
        };
        let instance = optional(
            self.transport
                .execute::<ops::ServiceInstance>(token, vars)
                .await,
        )?
        .map(|data| instance_from_query(data.service_instance))
        .transpose()?;
        match instance {
            Some(instance) => Ok(Some(self.correct_stale_failure(token, instance).await?)),
            None => Ok(None),
        }
    }

    async fn restart_source(
        &self,
        token: &RailwayToken,
        environment: &RailwayEnvironmentId,
        service: &RailwayServiceId,
    ) -> RailwayResult<Option<Deployment>> {
        let history = self
            .history(token, environment, service, HISTORY_SIZE)
            .await?;
        let chosen = restart_source(&history);
        // Verificação pela data: compara com a escolha feita só pela ordem da API.
        let undated: Vec<_> = history
            .iter()
            .map(|r| DeploymentRecord {
                created_at: None,
                ..r.clone()
            })
            .collect();
        let by_api_order = restart_source(&undated).map(|r| &r.deployment.id);
        if let (Some(c), Some(api)) = (chosen, by_api_order)
            && &c.deployment.id != api
        {
            tracing::warn!(
                chosen = %c.deployment.id,
                api_order = %api,
                "ordem da API divergiu da data de criação; usando o mais recente pela data"
            );
        }
        Ok(chosen.map(|r| r.deployment.clone()))
    }

    async fn get_deployment(
        &self,
        token: &RailwayToken,
        id: &RailwayDeploymentId,
    ) -> RailwayResult<Option<Deployment>> {
        let vars = ops::deployment::Variables { id: id.to_string() };
        optional(self.transport.execute::<ops::Deployment>(token, vars).await)?
            .map(|data| deployment_from_query(data.deployment))
            .transpose()
    }

    async fn stop_deployment(
        &self,
        token: &RailwayToken,
        id: &RailwayDeploymentId,
        mechanism: StopMechanism,
    ) -> RailwayResult<()> {
        let accepted = match mechanism {
            StopMechanism::Remove => {
                let vars = ops::deployment_remove::Variables { id: id.to_string() };
                self.transport
                    .execute::<ops::DeploymentRemove>(token, vars)
                    .await?
                    .deployment_remove
            }
            StopMechanism::Stop => {
                let vars = ops::deployment_stop::Variables { id: id.to_string() };
                self.transport
                    .execute::<ops::DeploymentStop>(token, vars)
                    .await?
                    .deployment_stop
            }
        };
        if accepted {
            Ok(())
        } else {
            Err(RailwayError::Unknown(format!(
                "o Railway recusou desligar o deployment {id}"
            )))
        }
    }

    async fn redeploy_deployment(
        &self,
        token: &RailwayToken,
        id: &RailwayDeploymentId,
    ) -> RailwayResult<Deployment> {
        let vars = ops::deployment_redeploy::Variables { id: id.to_string() };
        let data = self
            .transport
            .execute::<ops::DeploymentRedeploy>(token, vars)
            .await?;
        deployment_from_redeploy(data.deployment_redeploy)
    }

    async fn recent_deployments(
        &self,
        token: &RailwayToken,
        environment: &RailwayEnvironmentId,
        service: &RailwayServiceId,
        first: u32,
    ) -> RailwayResult<Vec<DeploymentRecord>> {
        self.history(token, environment, service, i64::from(first))
            .await
    }

    async fn deployment_logs(
        &self,
        token: &RailwayToken,
        id: &RailwayDeploymentId,
        query: &LogQuery,
    ) -> RailwayResult<Vec<LogLine>> {
        let vars = ops::deployment_logs::Variables {
            deployment_id: id.to_string(),
            start_date: query.start.map(|d| d.to_rfc3339()),
            end_date: query.end.map(|d| d.to_rfc3339()),
            filter: query.filter.clone(),
            limit: Some(i64::from(query.limit)),
        };
        let data = self
            .transport
            .execute::<ops::DeploymentLogs>(token, vars)
            .await?;
        Ok(log_lines(
            data.deployment_logs
                .into_iter()
                .map(|l| (l.timestamp, l.severity, l.message)),
        ))
    }

    async fn build_logs(
        &self,
        token: &RailwayToken,
        id: &RailwayDeploymentId,
        query: &LogQuery,
    ) -> RailwayResult<Vec<LogLine>> {
        let vars = ops::build_logs::Variables {
            deployment_id: id.to_string(),
            start_date: query.start.map(|d| d.to_rfc3339()),
            end_date: query.end.map(|d| d.to_rfc3339()),
            filter: query.filter.clone(),
            limit: Some(i64::from(query.limit)),
        };
        let data = self
            .transport
            .execute::<ops::BuildLogs>(token, vars)
            .await?;
        Ok(log_lines(
            data.build_logs
                .into_iter()
                .map(|l| (l.timestamp, l.severity, l.message)),
        ))
    }

    async fn project_usage(
        &self,
        token: &RailwayToken,
        project: &RailwayProjectId,
    ) -> RailwayResult<Vec<ServiceUsage>> {
        let vars = ops::project_usage::Variables {
            project_id: project.to_string(),
        };
        let data = self
            .transport
            .execute::<ops::ProjectUsage>(token, vars)
            .await?;
        data.usage
            .into_iter()
            .filter_map(|u| {
                let measure = measure_from_usage(&u.measurement)?;
                let service = u
                    .tags
                    .service_id
                    .as_deref()
                    .map(|id| parse_id(id, RailwayServiceId::parse))
                    .transpose();
                Some(service.map(|service| UsageAmount {
                    measure,
                    value: u.value,
                    service,
                }))
            })
            .collect()
    }

    async fn project_estimated_usage(
        &self,
        token: &RailwayToken,
        project: &RailwayProjectId,
    ) -> RailwayResult<Vec<ServiceUsage>> {
        let vars = ops::estimated_usage::Variables {
            project_id: project.to_string(),
        };
        let data = self
            .transport
            .execute::<ops::EstimatedUsage>(token, vars)
            .await?;
        Ok(data
            .estimated_usage
            .into_iter()
            .filter_map(|e| {
                Some(UsageAmount {
                    measure: measure_from_estimate(&e.measurement)?,
                    value: e.estimated_value,
                    service: None,
                })
            })
            .collect())
    }

    async fn billing_period(
        &self,
        token: &RailwayToken,
        workspace: &RailwayWorkspaceId,
    ) -> RailwayResult<BillingPeriod> {
        let vars = ops::billing_period::Variables {
            workspace_id: workspace.to_string(),
        };
        let data = self
            .transport
            .execute::<ops::BillingPeriod>(token, vars)
            .await?;
        let period = data.workspace.customer.billing_period;
        Ok(BillingPeriod {
            start: parse_instant(&period.start)?,
            end: parse_instant(&period.end)?,
        })
    }

    fn rate_limit_status(&self) -> RateLimitStatus {
        self.transport.rate_limit_status()
    }
    async fn service_variables(
        &self,
        token: &RailwayToken,
        project: &RailwayProjectId,
        environment: &RailwayEnvironmentId,
        service: &RailwayServiceId,
        unrendered: bool,
    ) -> RailwayResult<VariableMap> {
        let vars = ops::service_variables::Variables {
            project_id: project.to_string(),
            environment_id: environment.to_string(),
            service_id: service.to_string(),
            unrendered,
        };
        let data = self
            .transport
            .execute::<ops::ServiceVariables>(token, vars)
            .await?;
        Ok(data
            .variables
            .0
            .into_iter()
            .map(|(name, value)| (name, SecretValue::new(value)))
            .collect())
    }

    async fn list_buckets(
        &self,
        token: &RailwayToken,
        project: &RailwayProjectId,
    ) -> RailwayResult<Vec<RailwayBucket>> {
        paginate(|after| {
            let vars = ops::project_buckets::Variables {
                id: project.to_string(),
                first: PAGE_SIZE,
                after,
            };
            async move {
                let conn = self
                    .transport
                    .execute::<ops::ProjectBuckets>(token, vars)
                    .await?
                    .project
                    .buckets;
                let page = conn
                    .edges
                    .into_iter()
                    .map(|e| e.node)
                    .filter(|b| b.deleted_at.is_none())
                    .map(|b| {
                        Ok(RailwayBucket {
                            id: parse_id(&b.id, RailwayBucketId::parse)?,
                            name: b.name,
                        })
                    })
                    .collect::<RailwayResult<Vec<_>>>()?;
                Ok((
                    page,
                    conn.page_info.has_next_page,
                    conn.page_info.end_cursor,
                ))
            }
        })
        .await
    }

    async fn service_images(
        &self,
        token: &RailwayToken,
        environment: &RailwayEnvironmentId,
    ) -> RailwayResult<Vec<RailwayServiceImage>> {
        paginate(|after| {
            let vars = ops::environment_images::Variables {
                id: environment.to_string(),
                first: PAGE_SIZE,
                after,
            };
            async move {
                let env = self
                    .transport
                    .execute::<ops::EnvironmentImages>(token, vars)
                    .await?
                    .environment;
                if env.deleted_at.is_some() {
                    return Err(RailwayError::NotFound(format!("ambiente {}", env.id)));
                }
                let conn = env.service_instances;
                let page = conn
                    .edges
                    .into_iter()
                    .map(|e| e.node)
                    .filter(|i| i.deleted_at.is_none())
                    .map(|i| {
                        Ok(RailwayServiceImage {
                            service_id: parse_id(&i.service_id, RailwayServiceId::parse)?,
                            service_name: i.service_name,
                            image: i.source.and_then(|s| s.image),
                        })
                    })
                    .collect::<RailwayResult<Vec<_>>>()?;
                Ok((
                    page,
                    conn.page_info.has_next_page,
                    conn.page_info.end_cursor,
                ))
            }
        })
        .await
    }

    async fn bucket_keys(
        &self,
        token: &RailwayToken,
        project: &RailwayProjectId,
        environment: &RailwayEnvironmentId,
        bucket: &RailwayBucketId,
    ) -> RailwayResult<Option<BucketKeys>> {
        let vars = ops::bucket_credentials::Variables {
            project_id: project.to_string(),
            environment_id: environment.to_string(),
            bucket_id: bucket.to_string(),
        };
        let data = self
            .transport
            .execute::<ops::BucketCredentials>(token, vars)
            .await?;
        Ok(newest_keys(data.bucket_s3_credentials.into_iter().map(
            |k| (k.access_key_id, k.secret_access_key, k.created_at),
        )))
    }

    async fn reset_database_password(
        &self,
        token: &RailwayToken,
        environment: &RailwayEnvironmentId,
        service: &RailwayServiceId,
        database_type: &str,
    ) -> RailwayResult<DatabaseReset> {
        let vars = ops::database_password_reset::Variables {
            service_id: service.to_string(),
            environment_id: environment.to_string(),
            database_type: database_type.to_owned(),
        };
        let data = self
            .transport
            .execute::<ops::DatabasePasswordReset>(token, vars)
            .await?
            .database_password_reset;
        Ok(DatabaseReset {
            new_password: SecretValue::new(data.new_password),
            in_progress: data.rotation_in_progress.unwrap_or(false),
        })
    }

    async fn database_rotation_progress(
        &self,
        token: &RailwayToken,
        environment: &RailwayEnvironmentId,
        service: &RailwayServiceId,
    ) -> RailwayResult<Option<RotationProgress>> {
        let vars = ops::database_rotation_progress::Variables {
            environment_id: environment.to_string(),
            service_id: service.to_string(),
        };
        let data = self
            .transport
            .execute::<ops::DatabaseRotationProgress>(token, vars)
            .await?;
        Ok(data
            .database_password_rotation_progress
            .map(|p| RotationProgress {
                phase: p.phase,
                error: p.error,
            }))
    }

    async fn reset_bucket_keys(
        &self,
        token: &RailwayToken,
        project: &RailwayProjectId,
        environment: &RailwayEnvironmentId,
        bucket: &RailwayBucketId,
    ) -> RailwayResult<BucketKeys> {
        let vars = ops::bucket_credentials_reset::Variables {
            project_id: project.to_string(),
            environment_id: environment.to_string(),
            bucket_id: bucket.to_string(),
        };
        let k = self
            .transport
            .execute::<ops::BucketCredentialsReset>(token, vars)
            .await?
            .bucket_credentials_reset;
        Ok(BucketKeys {
            access_key_id: SecretValue::new(k.access_key_id),
            secret_access_key: SecretValue::new(k.secret_access_key),
        })
    }

    async fn upsert_variable(
        &self,
        token: &RailwayToken,
        project: &RailwayProjectId,
        environment: &RailwayEnvironmentId,
        service: &RailwayServiceId,
        name: &str,
        value: &SecretValue,
    ) -> RailwayResult<()> {
        let vars = ops::variable_upsert::Variables {
            project_id: project.to_string(),
            environment_id: environment.to_string(),
            service_id: service.to_string(),
            name: name.to_owned(),
            value: value.expose().to_owned(),
        };
        let ok = self
            .transport
            .execute::<ops::VariableUpsert>(token, vars)
            .await?
            .variable_upsert;
        accepted(ok, &format!("gravar a variável {name}"))
    }

    async fn redeploy_service_instance(
        &self,
        token: &RailwayToken,
        environment: &RailwayEnvironmentId,
        service: &RailwayServiceId,
    ) -> RailwayResult<()> {
        let vars = ops::service_instance_redeploy::Variables {
            environment_id: environment.to_string(),
            service_id: service.to_string(),
        };
        let ok = self
            .transport
            .execute::<ops::ServiceInstanceRedeploy>(token, vars)
            .await?
            .service_instance_redeploy;
        accepted(ok, &format!("redeployar o serviço {service}"))
    }
}
