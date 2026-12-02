//! `RailwayGateway` falso e programável, para testes dos casos de uso e da API.
//! Disponível com a feature `testkit`.

use std::collections::{HashMap, HashSet, VecDeque};
use std::sync::Mutex;
use std::time::Duration;

use async_trait::async_trait;
use domain::costs::{UsageAmount, UsageMeasure};
use domain::deployment::{Deployment, DeploymentStatus};
use domain::ids::{
    RailwayBucketId, RailwayDeploymentId, RailwayEnvironmentId, RailwayProjectId, RailwayServiceId,
    RailwayWorkspaceId,
};
use domain::logs::{LogLine, LogQuery};
use domain::power::{DeploymentRecord, StopMechanism};
use domain::state::InstanceSnapshot;

use crate::railway::*;

/// UUID determinístico para testes.
pub fn rid<T: std::str::FromStr>(n: u32) -> T
where
    T::Err: std::fmt::Debug,
{
    format!("00000000-0000-4000-8000-{n:012}").parse().unwrap()
}

#[derive(Debug, Clone)]
struct FakeInstance {
    project: RailwayProjectId,
    service_name: String,
    snapshot: InstanceSnapshot,
    /// Leituras restantes em transição e o snapshot final depois delas.
    pending: Option<(u32, InstanceSnapshot)>,
}

#[derive(Default)]
struct State {
    tokens: HashSet<String>,
    account: Option<AccountInfo>,
    workspaces: HashMap<RailwayWorkspaceId, WorkspaceInfo>,
    projects: Vec<RailwayProjectDetail>,
    instances: HashMap<(RailwayEnvironmentId, RailwayServiceId), FakeInstance>,
    calls: Vec<String>,
    fail_next: HashMap<String, VecDeque<RailwayError>>,
    fail_deployment: HashMap<RailwayDeploymentId, RailwayError>,
    redeploy_outcome: HashMap<RailwayDeploymentId, DeploymentStatus>,
    /// Mutations aceitas cujo efeito nunca se materializa (para testar timeouts).
    stuck: HashSet<RailwayDeploymentId>,
    /// Mutations aplicadas que respondem como "resultado incerto" (timeout após envio).
    uncertain: HashSet<RailwayDeploymentId>,
    unavailable: bool,
    /// Como o Railway real: `latestDeployment` omite deployments `REMOVED`.
    hide_removed_latest: bool,
    /// Resposta de `restart_source` por instância (o "último commit que subiu").
    restart_sources: HashMap<(RailwayEnvironmentId, RailwayServiceId), Deployment>,
    settle_reads: u32,
    mutation_delay: Duration,
    in_flight: usize,
    max_in_flight: usize,
    next_deployment: u32,
    rate_limit: RateLimitStatus,
    runtime_logs: HashMap<RailwayDeploymentId, Vec<LogLine>>,
    build_logs: HashMap<RailwayDeploymentId, Vec<LogLine>>,
    /// Histórico de deployments por instância; sem entrada, usa o snapshot atual.
    histories: HashMap<(RailwayEnvironmentId, RailwayServiceId), Vec<DeploymentRecord>>,
    usage: HashMap<RailwayProjectId, Vec<ServiceUsage>>,
    estimated: HashMap<RailwayProjectId, Vec<ServiceUsage>>,
    billing_periods: HashMap<RailwayWorkspaceId, BillingPeriod>,
    /// Falha persistente nas consultas de uso de um projeto.
    fail_usage: HashMap<RailwayProjectId, RailwayError>,
    /// Variáveis por instância (o fake não distingue valor renderizado).
    variables: HashMap<(RailwayEnvironmentId, RailwayServiceId), HashMap<String, String>>,
    images: HashMap<(RailwayEnvironmentId, RailwayServiceId), String>,
    buckets: HashMap<RailwayProjectId, Vec<RailwayBucket>>,
    bucket_keys: HashMap<(RailwayEnvironmentId, RailwayBucketId), (String, String)>,
    /// Fases restantes de uma rotação HA após o reset.
    ha_phases: HashMap<(RailwayEnvironmentId, RailwayServiceId), VecDeque<RotationProgress>>,
    ha_running: HashMap<(RailwayEnvironmentId, RailwayServiceId), VecDeque<RotationProgress>>,
    /// Operações (nome do método) aplicadas que respondem como "resultado incerto".
    uncertain_ops: HashSet<String>,
    /// Variáveis cuja gravação falha sempre (nome da variável).
    fail_variable: HashMap<String, RailwayError>,
    next_secret: u32,
}

pub struct FakeRailway {
    state: Mutex<State>,
}

impl Default for FakeRailway {
    fn default() -> Self {
        Self::new()
    }
}

fn deployment(id: RailwayDeploymentId, status: DeploymentStatus) -> Deployment {
    Deployment {
        id,
        status,
        can_redeploy: true,
        stopped: false,
    }
}

impl FakeRailway {
    pub fn new() -> Self {
        Self {
            state: Mutex::new(State {
                next_deployment: 5000,
                ..Default::default()
            }),
        }
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, State> {
        self.state.lock().unwrap()
    }

    pub fn accept_token(&self, token: &str) -> &Self {
        self.lock().tokens.insert(token.to_owned());
        self
    }

    pub fn with_account(&self, name: &str, email: &str, workspaces: &[(u32, &str)]) -> &Self {
        let workspaces: Vec<_> = workspaces
            .iter()
            .map(|(n, name)| WorkspaceInfo {
                id: rid(*n),
                name: (*name).into(),
            })
            .collect();
        let mut s = self.lock();
        for w in &workspaces {
            s.workspaces.insert(w.id.clone(), w.clone());
        }
        s.account = Some(AccountInfo {
            name: Some(name.into()),
            email: email.into(),
            workspaces,
        });
        self
    }

    pub fn with_workspace(&self, n: u32, name: &str) -> &Self {
        self.lock().workspaces.insert(
            rid(n),
            WorkspaceInfo {
                id: rid(n),
                name: name.into(),
            },
        );
        self
    }

    /// Logs de runtime do deployment `deployment_n`.
    pub fn with_runtime_logs(&self, deployment_n: u32, lines: Vec<LogLine>) -> &Self {
        self.lock().runtime_logs.insert(rid(deployment_n), lines);
        self
    }

    /// Logs de build do deployment `deployment_n`.
    pub fn with_build_logs(&self, deployment_n: u32, lines: Vec<LogLine>) -> &Self {
        self.lock().build_logs.insert(rid(deployment_n), lines);
        self
    }

    /// Histórico de deployments (do mais novo para o mais antigo) de uma instância.
    pub fn with_history(&self, env: u32, service: u32, history: Vec<DeploymentRecord>) -> &Self {
        self.lock()
            .histories
            .insert((rid(env), rid(service)), history);
        self
    }

    pub fn add_project(&self, n: u32, name: &str, workspace: Option<u32>) -> &Self {
        self.lock().projects.push(RailwayProjectDetail {
            project: RailwayProject {
                id: rid(n),
                name: name.into(),
                description: None,
                workspace_id: workspace.map(rid),
            },
            environments: vec![],
            services: vec![],
        });
        self
    }

    /// Uso do ciclo atual do projeto `project`, atribuído ao serviço `service`.
    pub fn with_usage(
        &self,
        project: u32,
        service: Option<u32>,
        measure: UsageMeasure,
        value: f64,
    ) -> &Self {
        self.lock()
            .usage
            .entry(rid(project))
            .or_default()
            .push(UsageAmount {
                measure,
                value,
                service: service.map(rid),
            });
        self
    }

    /// Uso projetado ao fim do ciclo para o projeto `project`.
    pub fn with_estimate(&self, project: u32, measure: UsageMeasure, value: f64) -> &Self {
        self.lock()
            .estimated
            .entry(rid(project))
            .or_default()
            .push(UsageAmount {
                measure,
                value,
                service: None,
            });
        self
    }

    pub fn with_billing_period(&self, workspace: u32, period: BillingPeriod) -> &Self {
        self.lock().billing_periods.insert(rid(workspace), period);
        self
    }

    /// Faz as consultas de uso do projeto `project` falharem com `err`.
    pub fn fail_usage(&self, project: u32, err: RailwayError) -> &Self {
        self.lock().fail_usage.insert(rid(project), err);
        self
    }

    pub fn remove_project(&self, n: u32) -> &Self {
        let id: RailwayProjectId = rid(n);
        let mut s = self.lock();
        s.projects.retain(|p| p.project.id != id);
        s.instances.retain(|_, i| i.project != id);
        self
    }

    pub fn add_environment(&self, project: u32, n: u32, name: &str, ephemeral: bool) -> &Self {
        let project: RailwayProjectId = rid(project);
        let mut s = self.lock();
        let p = s
            .projects
            .iter_mut()
            .find(|p| p.project.id == project)
            .expect("projeto");
        p.environments.push(RailwayEnvironment {
            id: rid(n),
            name: name.into(),
            is_ephemeral: ephemeral,
        });
        self
    }

    pub fn add_service(&self, project: u32, n: u32, name: &str) -> &Self {
        let project: RailwayProjectId = rid(project);
        let mut s = self.lock();
        let p = s
            .projects
            .iter_mut()
            .find(|p| p.project.id == project)
            .expect("projeto");
        p.services.push(RailwayService {
            id: rid(n),
            name: name.into(),
        });
        self
    }

    /// Instância `running` com o deployment `deployment_n` ativo.
    pub fn add_running(&self, project: u32, env: u32, service: u32, deployment_n: u32) -> &Self {
        let d = deployment(rid(deployment_n), DeploymentStatus::Success);
        self.add_instance(
            project,
            env,
            service,
            InstanceSnapshot {
                deleted: false,
                latest: Some(d.clone()),
                active: vec![d],
            },
        )
    }

    /// Instância `stopped` com o deployment `deployment_n` removido.
    pub fn add_stopped(&self, project: u32, env: u32, service: u32, deployment_n: u32) -> &Self {
        let d = deployment(rid(deployment_n), DeploymentStatus::Removed);
        self.add_instance(
            project,
            env,
            service,
            InstanceSnapshot {
                deleted: false,
                latest: Some(d),
                active: vec![],
            },
        )
    }

    pub fn add_instance(
        &self,
        project: u32,
        env: u32,
        service: u32,
        snapshot: InstanceSnapshot,
    ) -> &Self {
        let mut s = self.lock();
        let project_id: RailwayProjectId = rid(project);
        let service_id: RailwayServiceId = rid(service);
        let name = s
            .projects
            .iter()
            .find(|p| p.project.id == project_id)
            .and_then(|p| p.services.iter().find(|x| x.id == service_id))
            .map(|x| x.name.clone())
            .unwrap_or_else(|| format!("service-{service}"));
        s.instances.insert(
            (rid(env), service_id),
            FakeInstance {
                project: project_id,
                service_name: name,
                snapshot,
                pending: None,
            },
        );
        self
    }

    pub fn set_snapshot(&self, env: u32, service: u32, snapshot: InstanceSnapshot) -> &Self {
        let key = (rid(env), rid(service));
        let mut s = self.lock();
        let inst = s.instances.get_mut(&key).expect("instância");
        inst.snapshot = snapshot;
        inst.pending = None;
        self
    }

    pub fn remove_instance(&self, env: u32, service: u32) -> &Self {
        self.lock().instances.remove(&(rid(env), rid(service)));
        self
    }

    /// A próxima chamada à operação (nome do método) falha com o erro.
    pub fn fail_next(&self, operation: &str, err: RailwayError) -> &Self {
        self.lock()
            .fail_next
            .entry(operation.into())
            .or_default()
            .push_back(err);
        self
    }

    /// Mutations sobre o deployment sempre falham.
    pub fn fail_deployment(&self, n: u32, err: RailwayError) -> &Self {
        self.lock().fail_deployment.insert(rid(n), err);
        self
    }

    /// Status final do deployment criado ao reimplantar `n`.
    pub fn redeploy_outcome(&self, n: u32, status: DeploymentStatus) -> &Self {
        self.lock().redeploy_outcome.insert(rid(n), status);
        self
    }

    /// Mutation sobre `n` é aceita mas o estado nunca muda.
    pub fn stuck(&self, n: u32) -> &Self {
        self.lock().stuck.insert(rid(n));
        self
    }

    /// Mutation sobre `n` é aplicada, mas a resposta se perde (timeout).
    pub fn uncertain(&self, n: u32) -> &Self {
        self.lock().uncertain.insert(rid(n));
        self
    }

    /// Reproduz o Railway: instância desligada vem sem `latestDeployment`; o último
    /// deployment só aparece em `last_deployment` (consulta `deployments`).
    pub fn railway_like_latest(&self) -> &Self {
        self.lock().hide_removed_latest = true;
        self
    }

    /// Define o deployment que o histórico indica como último commit que subiu.
    pub fn restart_from(&self, env: u32, service: u32, deployment: Deployment) -> &Self {
        self.lock()
            .restart_sources
            .insert((rid(env), rid(service)), deployment);
        self
    }

    pub fn set_unavailable(&self, unavailable: bool) -> &Self {
        self.lock().unavailable = unavailable;
        self
    }

    /// Leituras em `transitioning` antes de o efeito de uma mutation aparecer.
    pub fn settle_after(&self, reads: u32) -> &Self {
        self.lock().settle_reads = reads;
        self
    }

    pub fn mutation_delay(&self, delay: Duration) -> &Self {
        self.lock().mutation_delay = delay;
        self
    }

    pub fn set_rate_limit(&self, status: RateLimitStatus) -> &Self {
        self.lock().rate_limit = status;
        self
    }

    /// Variável de uma instância (cria a instância de variáveis se preciso).
    pub fn with_variable(&self, env: u32, service: u32, name: &str, value: &str) -> &Self {
        self.lock()
            .variables
            .entry((rid(env), rid(service)))
            .or_default()
            .insert(name.into(), value.into());
        self
    }

    pub fn variable(&self, env: u32, service: u32, name: &str) -> Option<String> {
        self.lock()
            .variables
            .get(&(rid(env), rid(service)))
            .and_then(|v| v.get(name).cloned())
    }

    /// Imagem de origem da instância.
    pub fn with_image(&self, env: u32, service: u32, image: &str) -> &Self {
        self.lock()
            .images
            .insert((rid(env), rid(service)), image.into());
        self
    }

    pub fn with_bucket(
        &self,
        project: u32,
        env: u32,
        bucket: u32,
        name: &str,
        keys: (&str, &str),
    ) -> &Self {
        let mut s = self.lock();
        s.buckets
            .entry(rid(project))
            .or_default()
            .push(RailwayBucket {
                id: rid(bucket),
                name: name.into(),
            });
        s.bucket_keys
            .insert((rid(env), rid(bucket)), (keys.0.into(), keys.1.into()));
        self
    }

    pub fn bucket_keys_of(&self, env: u32, bucket: u32) -> Option<(String, String)> {
        self.lock()
            .bucket_keys
            .get(&(rid(env), rid(bucket)))
            .cloned()
    }

    /// O próximo reset de senha do banco é de um cluster HA que passa pelas fases.
    pub fn with_ha_rotation(
        &self,
        env: u32,
        service: u32,
        phases: &[(&str, Option<&str>)],
    ) -> &Self {
        self.lock().ha_phases.insert(
            (rid(env), rid(service)),
            phases
                .iter()
                .map(|(phase, error)| RotationProgress {
                    phase: (*phase).into(),
                    error: error.map(str::to_owned),
                })
                .collect(),
        );
        self
    }

    /// A operação (nome do método) é aplicada, mas a resposta se perde (timeout).
    pub fn uncertain_op(&self, operation: &str) -> &Self {
        self.lock().uncertain_ops.insert(operation.into());
        self
    }

    /// Gravações da variável `name` sempre falham com o erro.
    pub fn fail_variable(&self, name: &str, err: RailwayError) -> &Self {
        self.lock().fail_variable.insert(name.into(), err);
        self
    }

    /// Chamadas da rotação de segredos que alteram o Railway.
    pub fn secret_mutations(&self) -> Vec<String> {
        const NAMES: [&str; 4] = [
            "reset_database_password",
            "reset_bucket_keys",
            "upsert_variable",
            "redeploy_service_instance",
        ];
        self.calls()
            .into_iter()
            .filter(|c| NAMES.iter().any(|n| c.starts_with(n)))
            .collect()
    }

    pub fn calls(&self) -> Vec<String> {
        self.lock().calls.clone()
    }

    pub fn mutation_calls(&self) -> Vec<String> {
        self.calls()
            .into_iter()
            .filter(|c| c.starts_with("deployment"))
            .collect()
    }

    pub fn max_in_flight(&self) -> usize {
        self.lock().max_in_flight
    }

    pub fn snapshot(&self, env: u32, service: u32) -> Option<InstanceSnapshot> {
        self.lock()
            .instances
            .get(&(rid(env), rid(service)))
            .map(|i| i.snapshot.clone())
    }

    fn enter(&self, call: String, token: &RailwayToken) -> RailwayResult<()> {
        let mut s = self.lock();
        let name = call.split('(').next().unwrap_or_default().to_owned();
        s.calls.push(call);
        if let Some(err) = s.fail_next.get_mut(&name).and_then(VecDeque::pop_front) {
            return Err(err);
        }
        if s.unavailable {
            return Err(RailwayError::Unavailable("simulado".into()));
        }
        if !s.tokens.contains(token.expose()) {
            return Err(RailwayError::Unauthorized);
        }
        Ok(())
    }

    async fn mutate<T>(
        &self,
        call: String,
        token: &RailwayToken,
        id: &RailwayDeploymentId,
        apply: impl FnOnce(&mut State) -> RailwayResult<T>,
    ) -> RailwayResult<T> {
        self.enter(call, token)?;
        let delay = {
            let mut s = self.lock();
            s.in_flight += 1;
            s.max_in_flight = s.max_in_flight.max(s.in_flight);
            s.mutation_delay
        };
        if !delay.is_zero() {
            tokio::time::sleep(delay).await;
        }
        let mut s = self.lock();
        s.in_flight -= 1;
        if let Some(err) = s.fail_deployment.get(id) {
            return Err(err.clone());
        }
        let uncertain = s.uncertain.contains(id);
        let result = apply(&mut s);
        if uncertain && result.is_ok() {
            let name = s.calls.last().cloned().unwrap_or_default();
            return Err(RailwayError::Uncertain(name));
        }
        result
    }
}

fn find_by_deployment<'a>(
    s: &'a mut State,
    id: &RailwayDeploymentId,
) -> Option<(
    &'a (RailwayEnvironmentId, RailwayServiceId),
    &'a mut FakeInstance,
)> {
    s.instances.iter_mut().find(|(_, i)| {
        i.snapshot.latest.as_ref().is_some_and(|d| &d.id == id)
            || i.snapshot.active.iter().any(|d| &d.id == id)
            || i.pending
                .as_ref()
                .is_some_and(|(_, f)| f.latest.as_ref().is_some_and(|d| &d.id == id))
    })
}

fn transitioning(base: &InstanceSnapshot, status: DeploymentStatus) -> InstanceSnapshot {
    let mut snap = base.clone();
    if let Some(latest) = snap.latest.as_mut() {
        latest.status = status;
    }
    snap.active
        .retain(|d| d.status != DeploymentStatus::Success);
    snap
}

#[async_trait]
impl RailwayGateway for FakeRailway {
    async fn me(&self, token: &RailwayToken) -> RailwayResult<AccountInfo> {
        self.enter("me".into(), token)?;
        self.lock()
            .account
            .clone()
            .ok_or(RailwayError::Unauthorized)
    }

    async fn workspace(
        &self,
        token: &RailwayToken,
        id: &RailwayWorkspaceId,
    ) -> RailwayResult<WorkspaceInfo> {
        self.enter(format!("workspace({id})"), token)?;
        self.lock()
            .workspaces
            .get(id)
            .cloned()
            .ok_or_else(|| RailwayError::NotFound(format!("workspace {id}")))
    }

    async fn list_projects(
        &self,
        token: &RailwayToken,
        workspace: Option<&RailwayWorkspaceId>,
    ) -> RailwayResult<Vec<RailwayProject>> {
        let label = workspace.map(ToString::to_string).unwrap_or_default();
        self.enter(format!("list_projects({label})"), token)?;
        Ok(self
            .lock()
            .projects
            .iter()
            .map(|p| p.project.clone())
            .filter(|p| workspace.is_none() || p.workspace_id.as_ref() == workspace)
            .collect())
    }

    async fn get_project(
        &self,
        token: &RailwayToken,
        id: &RailwayProjectId,
    ) -> RailwayResult<Option<RailwayProjectDetail>> {
        self.enter(format!("get_project({id})"), token)?;
        Ok(self
            .lock()
            .projects
            .iter()
            .find(|p| &p.project.id == id)
            .cloned())
    }

    async fn list_service_instances(
        &self,
        token: &RailwayToken,
        environment: &RailwayEnvironmentId,
    ) -> RailwayResult<Option<Vec<RailwayServiceInstance>>> {
        self.enter(format!("list_service_instances({environment})"), token)?;
        let mut s = self.lock();
        let hide_removed = s.hide_removed_latest;
        let exists = s
            .projects
            .iter()
            .any(|p| p.environments.iter().any(|e| &e.id == environment));
        if !exists {
            return Ok(None);
        }
        let mut out: Vec<_> = s
            .instances
            .iter_mut()
            .filter(|((env, _), _)| env == environment)
            .map(|((env, service), inst)| read_instance(env, service, inst))
            .map(|i| hide(i, hide_removed))
            .collect();
        out.sort_by(|a, b| a.service_id.cmp(&b.service_id));
        Ok(Some(out))
    }

    async fn get_service_instance(
        &self,
        token: &RailwayToken,
        environment: &RailwayEnvironmentId,
        service: &RailwayServiceId,
    ) -> RailwayResult<Option<RailwayServiceInstance>> {
        self.enter(
            format!("get_service_instance({environment},{service})"),
            token,
        )?;
        let mut s = self.lock();
        Ok(s.instances
            .get_mut(&(environment.clone(), service.clone()))
            .map(|inst| read_instance(environment, service, inst)))
    }

    async fn restart_source(
        &self,
        token: &RailwayToken,
        environment: &RailwayEnvironmentId,
        service: &RailwayServiceId,
    ) -> RailwayResult<Option<Deployment>> {
        self.enter(format!("restart_source({environment},{service})"), token)?;
        let s = self.lock();
        let key = (environment.clone(), service.clone());
        if let Some(source) = s.restart_sources.get(&key) {
            return Ok(Some(source.clone()));
        }
        Ok(s.instances
            .get(&key)
            .and_then(|i| i.snapshot.latest.clone()))
    }

    async fn get_deployment(
        &self,
        token: &RailwayToken,
        id: &RailwayDeploymentId,
    ) -> RailwayResult<Option<Deployment>> {
        self.enter(format!("get_deployment({id})"), token)?;
        let mut s = self.lock();
        Ok(find_by_deployment(&mut s, id).and_then(|(_, i)| {
            i.snapshot
                .latest
                .iter()
                .chain(i.snapshot.active.iter())
                .find(|d| &d.id == id)
                .cloned()
        }))
    }

    async fn stop_deployment(
        &self,
        token: &RailwayToken,
        id: &RailwayDeploymentId,
        mechanism: StopMechanism,
    ) -> RailwayResult<()> {
        let op = match mechanism {
            StopMechanism::Remove => "deploymentRemove",
            StopMechanism::Stop => "deploymentStop",
        };
        self.mutate(format!("{op}({id})"), token, id, |s| {
            let stuck = s.stuck.contains(id);
            let settle = s.settle_reads;
            let (_, inst) = find_by_deployment(s, id)
                .ok_or_else(|| RailwayError::NotFound(format!("deployment {id}")))?;
            if stuck {
                return Ok(());
            }
            let mut stopped = inst.snapshot.clone();
            stopped.active.retain(|d| &d.id != id);
            if let Some(latest) = stopped.latest.as_mut().filter(|d| &d.id == id) {
                match mechanism {
                    StopMechanism::Remove => latest.status = DeploymentStatus::Removed,
                    StopMechanism::Stop => latest.stopped = true,
                }
            }
            if settle == 0 {
                inst.snapshot = stopped;
            } else {
                inst.snapshot = transitioning(&inst.snapshot, DeploymentStatus::Removing);
                inst.pending = Some((settle - 1, stopped));
            }
            Ok(())
        })
        .await
    }

    async fn redeploy_deployment(
        &self,
        token: &RailwayToken,
        id: &RailwayDeploymentId,
    ) -> RailwayResult<Deployment> {
        self.mutate(format!("deploymentRedeploy({id})"), token, id, |s| {
            s.next_deployment += 1;
            let new_id: RailwayDeploymentId = rid(s.next_deployment);
            let outcome = s
                .redeploy_outcome
                .get(id)
                .copied()
                .unwrap_or(DeploymentStatus::Success);
            let stuck = s.stuck.contains(id);
            let settle = s.settle_reads;
            // Também aceita o deployment indicado pelo histórico (`restart_from`).
            let from_history = s
                .restart_sources
                .iter()
                .find(|(_, d)| &d.id == id)
                .map(|(key, _)| key.clone());
            let inst = match from_history {
                Some(key) => s.instances.get_mut(&key),
                None => find_by_deployment(s, id).map(|(_, inst)| inst),
            }
            .ok_or_else(|| RailwayError::NotFound(format!("deployment {id}")))?;
            let created = deployment(new_id.clone(), DeploymentStatus::Initializing);
            if stuck {
                inst.snapshot.latest = Some(created.clone());
                return Ok(created);
            }
            let final_deployment = deployment(new_id, outcome);
            let final_snapshot = InstanceSnapshot {
                deleted: false,
                latest: Some(final_deployment.clone()),
                active: if outcome == DeploymentStatus::Success {
                    vec![final_deployment]
                } else {
                    vec![]
                },
            };
            if settle == 0 {
                inst.snapshot = final_snapshot;
            } else {
                inst.snapshot = InstanceSnapshot {
                    deleted: false,
                    latest: Some(created.clone()),
                    active: vec![],
                };
                inst.pending = Some((settle - 1, final_snapshot));
            }
            Ok(created)
        })
        .await
    }

    async fn recent_deployments(
        &self,
        token: &RailwayToken,
        environment: &RailwayEnvironmentId,
        service: &RailwayServiceId,
        first: u32,
    ) -> RailwayResult<Vec<DeploymentRecord>> {
        self.enter(
            format!("recent_deployments({environment},{service})"),
            token,
        )?;
        let s = self.lock();
        let key = (environment.clone(), service.clone());
        let mut records = match s.histories.get(&key) {
            Some(history) => history.clone(),
            None => s
                .instances
                .get(&key)
                .and_then(|i| i.snapshot.latest.clone())
                .map(|deployment| DeploymentRecord {
                    deployment,
                    created_at: None,
                    is_redeploy: false,
                })
                .into_iter()
                .collect(),
        };
        records.truncate(first as usize);
        Ok(records)
    }

    async fn deployment_logs(
        &self,
        token: &RailwayToken,
        id: &RailwayDeploymentId,
        query: &LogQuery,
    ) -> RailwayResult<Vec<LogLine>> {
        self.enter(format!("deployment_logs({id})"), token)?;
        let lines = self
            .lock()
            .runtime_logs
            .get(id)
            .cloned()
            .unwrap_or_default();
        Ok(window(lines, query))
    }

    async fn build_logs(
        &self,
        token: &RailwayToken,
        id: &RailwayDeploymentId,
        query: &LogQuery,
    ) -> RailwayResult<Vec<LogLine>> {
        self.enter(format!("build_logs({id})"), token)?;
        let lines = self.lock().build_logs.get(id).cloned().unwrap_or_default();
        Ok(window(lines, query))
    }

    async fn project_usage(
        &self,
        token: &RailwayToken,
        project: &RailwayProjectId,
    ) -> RailwayResult<Vec<ServiceUsage>> {
        self.enter(format!("project_usage({project})"), token)?;
        let s = self.lock();
        if let Some(err) = s.fail_usage.get(project) {
            return Err(err.clone());
        }
        Ok(s.usage.get(project).cloned().unwrap_or_default())
    }

    async fn project_estimated_usage(
        &self,
        token: &RailwayToken,
        project: &RailwayProjectId,
    ) -> RailwayResult<Vec<ServiceUsage>> {
        self.enter(format!("project_estimated_usage({project})"), token)?;
        let s = self.lock();
        if let Some(err) = s.fail_usage.get(project) {
            return Err(err.clone());
        }
        Ok(s.estimated.get(project).cloned().unwrap_or_default())
    }

    async fn billing_period(
        &self,
        token: &RailwayToken,
        workspace: &RailwayWorkspaceId,
    ) -> RailwayResult<BillingPeriod> {
        self.enter(format!("billing_period({workspace})"), token)?;
        self.lock()
            .billing_periods
            .get(workspace)
            .copied()
            .ok_or(RailwayError::Unauthorized)
    }

    fn rate_limit_status(&self) -> RateLimitStatus {
        self.lock().rate_limit.clone()
    }

    async fn service_variables(
        &self,
        token: &RailwayToken,
        _project: &RailwayProjectId,
        environment: &RailwayEnvironmentId,
        service: &RailwayServiceId,
        unrendered: bool,
    ) -> RailwayResult<VariableMap> {
        self.enter(
            format!("service_variables({environment},{service},{unrendered})"),
            token,
        )?;
        Ok(self
            .lock()
            .variables
            .get(&(environment.clone(), service.clone()))
            .map(|vars| {
                vars.iter()
                    .map(|(k, v)| (k.clone(), SecretValue::new(v.clone())))
                    .collect()
            })
            .unwrap_or_default())
    }

    async fn list_buckets(
        &self,
        token: &RailwayToken,
        project: &RailwayProjectId,
    ) -> RailwayResult<Vec<RailwayBucket>> {
        self.enter(format!("list_buckets({project})"), token)?;
        Ok(self
            .lock()
            .buckets
            .get(project)
            .cloned()
            .unwrap_or_default())
    }

    async fn service_images(
        &self,
        token: &RailwayToken,
        environment: &RailwayEnvironmentId,
    ) -> RailwayResult<Vec<RailwayServiceImage>> {
        self.enter(format!("service_images({environment})"), token)?;
        let s = self.lock();
        let mut out: Vec<_> = s
            .instances
            .iter()
            .filter(|((env, _), _)| env == environment)
            .map(|((env, service), inst)| RailwayServiceImage {
                service_id: service.clone(),
                service_name: inst.service_name.clone(),
                image: s.images.get(&(env.clone(), service.clone())).cloned(),
            })
            .collect();
        out.sort_by(|a, b| a.service_id.cmp(&b.service_id));
        Ok(out)
    }

    async fn bucket_keys(
        &self,
        token: &RailwayToken,
        _project: &RailwayProjectId,
        environment: &RailwayEnvironmentId,
        bucket: &RailwayBucketId,
    ) -> RailwayResult<Option<BucketKeys>> {
        self.enter(format!("bucket_keys({environment},{bucket})"), token)?;
        Ok(self
            .lock()
            .bucket_keys
            .get(&(environment.clone(), bucket.clone()))
            .map(|(ak, sk)| BucketKeys {
                access_key_id: SecretValue::new(ak.clone()),
                secret_access_key: SecretValue::new(sk.clone()),
            }))
    }

    async fn reset_database_password(
        &self,
        token: &RailwayToken,
        environment: &RailwayEnvironmentId,
        service: &RailwayServiceId,
        database_type: &str,
    ) -> RailwayResult<DatabaseReset> {
        self.enter(
            format!("reset_database_password({environment},{service},{database_type})"),
            token,
        )?;
        let mut s = self.lock();
        s.next_secret += 1;
        let new = format!("nova-senha-{}", s.next_secret);
        let key = (environment.clone(), service.clone());
        // Como o Railway: troca a senha nas variáveis do próprio serviço de banco.
        let vars = s.variables.entry(key.clone()).or_default();
        let old = domain::secrets::DatabaseEngine::ALL
            .iter()
            .flat_map(|e| e.password_variables())
            .find_map(|name| vars.get(*name).cloned());
        if let Some(old) = old.filter(|o| !o.is_empty()) {
            for value in vars.values_mut() {
                *value = value.replace(&old, &new);
            }
        }
        let in_progress = match s.ha_phases.remove(&key) {
            Some(phases) => {
                s.ha_running.insert(key, phases);
                true
            }
            None => false,
        };
        if s.uncertain_ops.contains("reset_database_password") {
            return Err(RailwayError::Uncertain("databasePasswordReset".into()));
        }
        Ok(DatabaseReset {
            new_password: SecretValue::new(new),
            in_progress,
        })
    }

    async fn database_rotation_progress(
        &self,
        token: &RailwayToken,
        environment: &RailwayEnvironmentId,
        service: &RailwayServiceId,
    ) -> RailwayResult<Option<RotationProgress>> {
        self.enter(
            format!("database_rotation_progress({environment},{service})"),
            token,
        )?;
        let mut s = self.lock();
        let key = (environment.clone(), service.clone());
        let Some(phases) = s.ha_running.get_mut(&key) else {
            return Ok(None);
        };
        let next = phases.pop_front();
        if phases.is_empty() {
            s.ha_running.remove(&key);
        }
        Ok(next)
    }

    async fn reset_bucket_keys(
        &self,
        token: &RailwayToken,
        _project: &RailwayProjectId,
        environment: &RailwayEnvironmentId,
        bucket: &RailwayBucketId,
    ) -> RailwayResult<BucketKeys> {
        self.enter(format!("reset_bucket_keys({environment},{bucket})"), token)?;
        let mut s = self.lock();
        let key = (environment.clone(), bucket.clone());
        if !s.bucket_keys.contains_key(&key) {
            return Err(RailwayError::NotFound(format!("bucket {bucket}")));
        }
        s.next_secret += 1;
        let keys = (
            format!("AK{}", s.next_secret),
            format!("SK-nova-{}", s.next_secret),
        );
        s.bucket_keys.insert(key, keys.clone());
        if s.uncertain_ops.contains("reset_bucket_keys") {
            return Err(RailwayError::Uncertain("bucketCredentialsReset".into()));
        }
        Ok(BucketKeys {
            access_key_id: SecretValue::new(keys.0),
            secret_access_key: SecretValue::new(keys.1),
        })
    }

    async fn upsert_variable(
        &self,
        token: &RailwayToken,
        _project: &RailwayProjectId,
        environment: &RailwayEnvironmentId,
        service: &RailwayServiceId,
        name: &str,
        value: &SecretValue,
    ) -> RailwayResult<()> {
        self.enter(
            format!("upsert_variable({environment},{service},{name})"),
            token,
        )?;
        let mut s = self.lock();
        if let Some(err) = s.fail_variable.get(name) {
            return Err(err.clone());
        }
        s.variables
            .entry((environment.clone(), service.clone()))
            .or_default()
            .insert(name.to_owned(), value.expose().to_owned());
        Ok(())
    }

    async fn redeploy_service_instance(
        &self,
        token: &RailwayToken,
        environment: &RailwayEnvironmentId,
        service: &RailwayServiceId,
    ) -> RailwayResult<()> {
        self.enter(
            format!("redeploy_service_instance({environment},{service})"),
            token,
        )?;
        Ok(())
    }
}

/// Aplica o intervalo e o limite como o Railway: as `limit` linhas mais recentes.
fn window(mut lines: Vec<LogLine>, query: &LogQuery) -> Vec<LogLine> {
    lines.retain(|l| {
        query.start.is_none_or(|s| l.timestamp >= s) && query.end.is_none_or(|e| l.timestamp <= e)
    });
    lines.sort_by_key(|l| l.timestamp);
    let skip = lines.len().saturating_sub(query.limit as usize);
    lines.split_off(skip)
}

fn hide(mut instance: RailwayServiceInstance, hide_removed: bool) -> RailwayServiceInstance {
    if hide_removed
        && instance
            .snapshot
            .latest
            .as_ref()
            .is_some_and(|d| d.status == DeploymentStatus::Removed)
    {
        instance.snapshot.latest = None;
    }
    instance
}

fn read_instance(
    env: &RailwayEnvironmentId,
    service: &RailwayServiceId,
    inst: &mut FakeInstance,
) -> RailwayServiceInstance {
    if let Some((left, final_snapshot)) = inst.pending.take() {
        if left == 0 {
            inst.snapshot = final_snapshot;
        } else {
            inst.pending = Some((left - 1, final_snapshot));
        }
    }
    RailwayServiceInstance {
        service_id: service.clone(),
        service_name: inst.service_name.clone(),
        environment_id: env.clone(),
        snapshot: inst.snapshot.clone(),
        custom_domains: vec![],
    }
}
