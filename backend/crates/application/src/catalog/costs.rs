//! Custos do ciclo de cobrança atual dos projetos gerenciados, lidos do Railway e
//! convertidos em USD pelos preços unitários configurados. Nada é gravado no banco:
//! a última leitura fica só em memória, por um intervalo curto.

use std::collections::HashMap;
use std::sync::Arc;

use chrono::{DateTime, Utc};
use domain::catalog::Project;
use domain::costs::{ResourceBreakdown, UnitPrices};
use domain::ids::{ProjectId, RailwayProjectId, RailwayServiceId, RailwayWorkspaceId, ServiceId};
use serde::Serialize;
use tokio::sync::{Mutex, RwLock, Semaphore};
use tokio::task::JoinSet;

use crate::credentials::{ActiveCredential, CredentialService};
use crate::error::{AppError, AppResult};
use crate::ports::{Clock, InventoryRepository, ProjectRepository};
use crate::railway::{BillingPeriod, RailwayError, RailwayGateway, ServiceUsage};

#[derive(Debug, Clone)]
pub struct CostsConfig {
    pub prices: UnitPrices,
    /// Por quanto tempo a última leitura é reaproveitada sem consultar o Railway.
    pub cache_ttl: std::time::Duration,
    /// Projetos consultados ao mesmo tempo (o limitador de taxa do transporte vale igual).
    pub max_concurrency: usize,
}

impl Default for CostsConfig {
    fn default() -> Self {
        Self {
            prices: UnitPrices::default(),
            cache_ttl: std::time::Duration::from_secs(300),
            max_concurrency: 4,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum ProjectCostStatus {
    Ok,
    Unavailable,
}

/// Motivo de uma falha exibida junto dos custos, com o mesmo `code` dos erros HTTP.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct CostError {
    pub code: &'static str,
    pub message: String,
}

impl From<&AppError> for CostError {
    fn from(err: &AppError) -> Self {
        let code = match err {
            AppError::CredentialInvalid => "credential_invalid",
            AppError::RateLimited(_) => "rate_limited",
            AppError::RailwayUnavailable(_) => "railway_unavailable",
            AppError::NotFound(_) => "not_found",
            _ => "railway_error",
        };
        Self {
            code,
            message: err.to_string(),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct ServiceCost {
    /// `None` para uso que o Railway não atribui a um serviço.
    pub railway_service_id: Option<RailwayServiceId>,
    /// Serviço do inventário local, quando gerenciado.
    pub service_id: Option<ServiceId>,
    pub name: Option<String>,
    pub managed: bool,
    pub current: f64,
    pub by_resource: ResourceBreakdown,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct ProjectCost {
    pub project_id: ProjectId,
    pub railway_project_id: RailwayProjectId,
    pub name: String,
    pub status: ProjectCostStatus,
    pub error: Option<CostError>,
    pub current: f64,
    pub estimated: f64,
    pub by_resource: ResourceBreakdown,
    /// Do maior para o menor custo acumulado.
    pub services: Vec<ServiceCost>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize)]
pub struct CostTotals {
    pub current: f64,
    pub estimated: f64,
    pub by_resource: ResourceBreakdown,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct CostReport {
    pub read_at: DateTime<Utc>,
    /// Leitura anterior devolvida porque a atualização falhou.
    pub stale: bool,
    /// Algum projeto não pôde ser lido; os totais cobrem só os demais.
    pub incomplete: bool,
    pub error: Option<CostError>,
    pub period: Option<BillingPeriod>,
    pub currency: &'static str,
    pub totals: CostTotals,
    /// Do maior para o menor custo acumulado.
    pub projects: Vec<ProjectCost>,
}

/// Uso bruto de um projeto, como lido do Railway.
struct ProjectUsage {
    current: Vec<ServiceUsage>,
    estimated: Vec<ServiceUsage>,
}

pub struct CostsService {
    projects: Arc<dyn ProjectRepository>,
    inventory: Arc<dyn InventoryRepository>,
    credentials: Arc<CredentialService>,
    railway: Arc<dyn RailwayGateway>,
    clock: Arc<dyn Clock>,
    config: CostsConfig,
    cache: RwLock<Option<CostReport>>,
    /// Uma releitura por vez: quem chega durante uma releitura aproveita o resultado.
    refreshing: Mutex<()>,
}

fn by_cost_desc<T>(items: &mut [T], cost: impl Fn(&T) -> f64) {
    items.sort_by(|a, b| cost(b).total_cmp(&cost(a)));
}

impl CostsService {
    pub fn new(
        projects: Arc<dyn ProjectRepository>,
        inventory: Arc<dyn InventoryRepository>,
        credentials: Arc<CredentialService>,
        railway: Arc<dyn RailwayGateway>,
        clock: Arc<dyn Clock>,
        config: CostsConfig,
    ) -> Self {
        Self {
            projects,
            inventory,
            credentials,
            railway,
            clock,
            config,
            cache: RwLock::new(None),
            refreshing: Mutex::new(()),
        }
    }

    /// Leitura dentro do intervalo de cache, se houver.
    async fn cached(&self, newer_than: Option<DateTime<Utc>>) -> Option<CostReport> {
        let cache = self.cache.read().await;
        let report = cache.as_ref()?;
        let fresh = match newer_than {
            Some(since) => report.read_at > since,
            None => {
                let ttl = chrono::Duration::from_std(self.config.cache_ttl).unwrap_or_default();
                self.clock.now() - report.read_at < ttl
            }
        };
        fresh.then(|| report.clone())
    }

    /// Custos do ciclo atual. `refresh` ignora o cache e relê o Railway.
    pub async fn report(&self, refresh: bool) -> AppResult<CostReport> {
        // Sem credencial utilizável não há o que mostrar, nem a leitura anterior.
        let credential = self.credentials.active().await?;
        let requested_at = self.clock.now();
        if !refresh && let Some(report) = self.cached(None).await {
            return Ok(report);
        }
        let _guard = self.refreshing.lock().await;
        // Outra requisição pode ter relido enquanto esperávamos.
        let newer_than = refresh.then_some(requested_at);
        if let Some(report) = self.cached(newer_than).await {
            return Ok(report);
        }
        match self.read(&credential).await {
            Ok(report) => {
                *self.cache.write().await = Some(report.clone());
                Ok(report)
            }
            Err(err) => match self.cache.read().await.clone() {
                // A credencial recusada não deve continuar mostrando dados antigos.
                Some(previous) if err != AppError::CredentialInvalid => Ok(CostReport {
                    stale: true,
                    error: Some(CostError::from(&err)),
                    ..previous
                }),
                _ => Err(err),
            },
        }
    }

    async fn read(&self, credential: &ActiveCredential) -> AppResult<CostReport> {
        let projects = self.projects.list().await?;
        let mut tasks = JoinSet::new();
        let permits = Arc::new(Semaphore::new(self.config.max_concurrency.max(1)));
        for (index, project) in projects.iter().enumerate() {
            let railway = self.railway.clone();
            let token = credential.token.clone();
            let id = project.railway_project_id.clone();
            let permits = permits.clone();
            tasks.spawn(async move {
                let _permit = permits.acquire_owned().await;
                let result = async {
                    let current = railway.project_usage(&token, &id).await?;
                    let estimated = railway.project_estimated_usage(&token, &id).await?;
                    Ok::<_, RailwayError>(ProjectUsage { current, estimated })
                }
                .await;
                (index, result)
            });
        }
        let mut results: Vec<Option<Result<ProjectUsage, RailwayError>>> =
            (0..projects.len()).map(|_| None).collect();
        while let Some(joined) = tasks.join_next().await {
            let (index, result) =
                joined.map_err(|e| AppError::Internal(format!("leitura de custos: {e}")))?;
            results[index] = Some(result);
        }
        let results: Vec<_> = results.into_iter().flatten().collect();

        // Recusa em todos os projetos é problema do token, não dos projetos.
        if !results.is_empty() && results.iter().all(|r| matches!(r, Err(e) if e.is_auth())) {
            self.credentials.mark_invalid(credential).await;
            return Err(AppError::CredentialInvalid);
        }
        // Nenhum projeto lido: a falha é da integração (indisponível, rate limit…).
        if let Some(Err(err)) = results.first()
            && results.iter().all(Result::is_err)
        {
            return Err(err.clone().into());
        }

        let mut costs = Vec::with_capacity(projects.len());
        for (project, result) in projects.iter().zip(results) {
            costs.push(match result {
                Ok(usage) => self.project_cost(project, &usage).await?,
                Err(err) => {
                    tracing::warn!(project = %project.id, %err, "falha ao ler custos do projeto");
                    unavailable(project, &AppError::from(err))
                }
            });
        }
        by_cost_desc(&mut costs, |p| p.current);

        let mut totals = CostTotals::default();
        for p in costs.iter().filter(|p| p.status == ProjectCostStatus::Ok) {
            totals.current += p.current;
            totals.estimated += p.estimated;
            totals.by_resource.merge(&p.by_resource);
        }
        Ok(CostReport {
            read_at: self.clock.now(),
            stale: false,
            incomplete: costs.iter().any(|p| p.status != ProjectCostStatus::Ok),
            error: None,
            period: self.period(credential, &projects).await,
            currency: "USD",
            totals,
            projects: costs,
        })
    }

    async fn project_cost(
        &self,
        project: &Project,
        usage: &ProjectUsage,
    ) -> AppResult<ProjectCost> {
        let prices = &self.config.prices;
        let local: HashMap<RailwayServiceId, _> = self
            .inventory
            .list_services(project.id)
            .await?
            .into_iter()
            .map(|s| (s.railway_service_id.clone(), s))
            .collect();

        let mut grouped: HashMap<Option<RailwayServiceId>, ResourceBreakdown> = HashMap::new();
        for amount in &usage.current {
            grouped
                .entry(amount.service.clone())
                .or_default()
                .add(amount.measure, prices.cost(amount.measure, amount.value));
        }
        let mut services: Vec<ServiceCost> = grouped
            .into_iter()
            .map(|(railway_id, by_resource)| {
                let service = railway_id.as_ref().and_then(|id| local.get(id));
                ServiceCost {
                    service_id: service.map(|s| s.id),
                    name: service.map(|s| s.name.clone()),
                    managed: service.is_some(),
                    railway_service_id: railway_id,
                    current: by_resource.total(),
                    by_resource,
                }
            })
            .collect();
        by_cost_desc(&mut services, |s| s.current);

        let by_resource = ResourceBreakdown::from_usage(prices, &usage.current);
        Ok(ProjectCost {
            project_id: project.id,
            railway_project_id: project.railway_project_id.clone(),
            name: project.shown_name().to_owned(),
            status: ProjectCostStatus::Ok,
            error: None,
            current: by_resource.total(),
            estimated: ResourceBreakdown::from_usage(prices, &usage.estimated).total(),
            by_resource,
            services,
        })
    }

    /// Ciclo de cobrança em melhor esforço: qualquer falha resulta em `None`, sem
    /// marcar a credencial (o token pode não ter acesso aos dados de cobrança).
    async fn period(
        &self,
        credential: &ActiveCredential,
        projects: &[Project],
    ) -> Option<BillingPeriod> {
        if projects.is_empty() {
            return None;
        }
        let token = &credential.token;
        let workspace: RailwayWorkspaceId = match &credential.metadata.workspace_id {
            Some(id) => id.clone(),
            None => {
                let first = &projects[0].railway_project_id;
                let remote = self.railway.list_projects(token, None).await;
                match remote {
                    Ok(list) => list.into_iter().find(|p| &p.id == first)?.workspace_id?,
                    Err(err) => {
                        tracing::info!(%err, "workspace dos custos indisponível");
                        return None;
                    }
                }
            }
        };
        match self.railway.billing_period(token, &workspace).await {
            Ok(period) => Some(period),
            Err(err) => {
                tracing::info!(%err, "período de cobrança indisponível");
                None
            }
        }
    }
}

fn unavailable(project: &Project, err: &AppError) -> ProjectCost {
    ProjectCost {
        project_id: project.id,
        railway_project_id: project.railway_project_id.clone(),
        name: project.shown_name().to_owned(),
        status: ProjectCostStatus::Unavailable,
        error: Some(CostError::from(err)),
        current: 0.0,
        estimated: 0.0,
        by_resource: ResourceBreakdown::default(),
        services: vec![],
    }
}
