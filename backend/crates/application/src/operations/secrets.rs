//! Rotação de segredos: cadastro de fontes e vínculos, plano, execução em segundo
//! plano (reset na origem → gravação das variáveis → um redeploy por instância em
//! execução), reaplicação e rotação periódica (change add-secret-rotation).
//!
//! Os valores de segredo vivem só em memória durante a execução: nada é persistido,
//! logado ou devolvido, e mensagens de erro passam por `redact`.

use std::collections::{BTreeMap, HashMap, HashSet};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use chrono::{DateTime, Utc};
use domain::catalog::{Environment, Project};
use domain::ids::{
    ProjectId, RailwayEnvironmentId, RailwayServiceId, SecretBindingId, SecretPlanId,
    SecretRotationId, SecretRotationItemId, SecretSourceId,
};
use domain::secrets::{
    BindingMode, BindingSpec, DatabaseEngine, InvalidSecretConfig, PlanBinding, PlanSource,
    RedeployDecision, RotationKind, RotationSchedule, RotationStatus, RotationTrigger,
    SecretBinding, SecretField, SecretGenerator, SecretPlan, SecretRotation, SecretRotationItem,
    SecretSource, SourceTarget, StepResult, aggregate, build_value, redact, redeploy_decision,
};
use domain::state::{ObservedState, observe};
use serde::Serialize;
use tokio::task::JoinHandle;

use crate::credentials::{ActiveCredential, CredentialService};
use crate::error::{AppError, AppResult};
use crate::ports::{
    Clock, InstanceView, InventoryRepository, Page, ProjectRepository, RepoError,
    SecretPlanOutcome, SecretRotationRepository, SecretSourceRepository,
};
use crate::power::SCHEDULER_USER;
use crate::railway::{
    RailwayBucket, RailwayError, RailwayGateway, RailwayServiceInstance, SecretValue,
};

const NO_BINDINGS: &str = "fonte sem vínculos";
const ACTIVE: &str = "já existe uma rotação em andamento para esta fonte";
const REPLACE_ON_REAPPLY: &str =
    "modo replace ignorado na reaplicação: o valor anterior do segredo não é conhecido";
const NOT_RUNNING: &str = "instância parada: usará o novo valor ao iniciar";
const UNKNOWN_STATE: &str = "estado da instância desconhecido: redeploy não feito";
const NOT_WRITTEN: &str = "variável não gravada";
const SOURCE_FAILED: &str = "a rotação na origem não foi concluída";
const SOURCE_UNCHANGED: &str = "variável de origem mantida na reaplicação";

#[derive(Debug, Clone)]
pub struct SecretsConfig {
    pub plan_ttl: Duration,
    /// Espera inicial e máxima entre consultas do progresso de uma rotação HA.
    pub poll_interval: Duration,
    pub poll_max_interval: Duration,
    /// Tempo máximo de uma rotação HA.
    pub ha_timeout: Duration,
}

impl Default for SecretsConfig {
    fn default() -> Self {
        Self {
            plan_ttl: Duration::from_secs(300),
            poll_interval: Duration::from_secs(5),
            poll_max_interval: Duration::from_secs(15),
            ha_timeout: Duration::from_secs(900),
        }
    }
}

/// Serviço de banco candidato a fonte, com o motor sugerido pela imagem.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct DatabaseCandidate {
    pub railway_service_id: RailwayServiceId,
    pub name: String,
    pub image: Option<String>,
    pub suggested_engine: Option<DatabaseEngine>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct EnvironmentCandidates {
    pub railway_environment_id: RailwayEnvironmentId,
    pub name: String,
    pub databases: Vec<DatabaseCandidate>,
    pub buckets: Vec<RailwayBucket>,
}

#[derive(Debug, Clone)]
pub struct NewSource {
    pub project_id: ProjectId,
    pub railway_environment_id: RailwayEnvironmentId,
    /// Sem nome: usa o do serviço ou do bucket no Railway.
    pub display_name: Option<String>,
    pub target: SourceTarget,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ScheduleInput {
    pub interval_days: u16,
    pub enabled: bool,
}

#[derive(Debug, Clone, Default)]
pub struct SourceChanges {
    pub display_name: Option<String>,
    pub engine: Option<DatabaseEngine>,
    pub generator: Option<SecretGenerator>,
    /// `Some(None)` remove a agenda.
    pub schedule: Option<Option<ScheduleInput>>,
}

/// Fonte com o contexto para listagem.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct SourceSummary {
    #[serde(flatten)]
    pub source: SecretSource,
    pub project_name: String,
    pub environment_name: String,
    pub railway_environment_id: RailwayEnvironmentId,
    pub binding_count: usize,
    pub last_rotation: Option<SecretRotation>,
}

/// Vínculo com a instância consumidora.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct BindingView {
    #[serde(flatten)]
    pub binding: SecretBinding,
    pub project_name: String,
    pub service_name: String,
    pub environment_name: String,
    pub observed_state: ObservedState,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct SourceDetail {
    #[serde(flatten)]
    pub summary: SourceSummary,
    pub bindings: Vec<BindingView>,
}

/// Resumo do processamento das rotações periódicas num ciclo do agendador.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct DueReport {
    pub started: usize,
    pub skipped: usize,
    pub failed: usize,
}

/// Valores de um segredo, só em memória.
#[derive(Debug, Clone, Default)]
struct Material(HashMap<SecretField, SecretValue>);

impl Material {
    fn get(&self, field: SecretField) -> Option<&str> {
        self.0.get(&field).map(SecretValue::expose)
    }

    fn values(&self) -> impl Iterator<Item = &str> {
        self.0.values().map(SecretValue::expose)
    }
}

/// Valores sensíveis manipulados numa execução, para redigir mensagens.
#[derive(Default)]
struct Sensitive(Vec<SecretValue>);

impl Sensitive {
    fn add<'a>(&mut self, values: impl IntoIterator<Item = &'a str>) {
        self.0.extend(
            values
                .into_iter()
                .filter(|v| !v.is_empty())
                .map(SecretValue::new),
        );
    }

    fn clean(&self, message: &str) -> String {
        redact(message, self.0.iter().map(SecretValue::expose))
    }
}

pub struct SecretRotationService {
    sources: Arc<dyn SecretSourceRepository>,
    rotations: Arc<dyn SecretRotationRepository>,
    projects: Arc<dyn ProjectRepository>,
    inventory: Arc<dyn InventoryRepository>,
    credentials: Arc<CredentialService>,
    railway: Arc<dyn RailwayGateway>,
    clock: Arc<dyn Clock>,
    config: SecretsConfig,
    workers: Mutex<Vec<JoinHandle<()>>>,
}

fn config_error(err: InvalidSecretConfig) -> AppError {
    AppError::Validation(err.to_string())
}

/// Mensagem de uma falha do Railway durante a execução (sem marcar a credencial:
/// recusa de escrita costuma ser falta de permissão no projeto, não token revogado).
fn railway_message(err: &RailwayError) -> String {
    match err {
        RailwayError::Unauthorized => {
            "o Railway recusou a operação: verifique se o token tem permissão de escrita no projeto"
                .into()
        }
        other => other.to_string(),
    }
}

impl SecretRotationService {
    #[allow(clippy::too_many_arguments)]
    pub fn new(
        sources: Arc<dyn SecretSourceRepository>,
        rotations: Arc<dyn SecretRotationRepository>,
        projects: Arc<dyn ProjectRepository>,
        inventory: Arc<dyn InventoryRepository>,
        credentials: Arc<CredentialService>,
        railway: Arc<dyn RailwayGateway>,
        clock: Arc<dyn Clock>,
        config: SecretsConfig,
    ) -> Self {
        Self {
            sources,
            rotations,
            projects,
            inventory,
            credentials,
            railway,
            clock,
            config,
            workers: Mutex::new(Vec::new()),
        }
    }

    async fn project(&self, id: ProjectId) -> AppResult<Project> {
        self.projects
            .get(id)
            .await?
            .ok_or_else(|| AppError::NotFound("projeto não encontrado".into()))
    }

    async fn source(&self, id: SecretSourceId) -> AppResult<SecretSource> {
        self.sources
            .get(id)
            .await?
            .ok_or_else(|| AppError::NotFound("fonte de segredo não encontrada".into()))
    }

    async fn environment(&self, source: &SecretSource) -> AppResult<Environment> {
        self.inventory
            .list_environments(source.project_id)
            .await?
            .into_iter()
            .find(|e| e.id == source.environment_id)
            .ok_or_else(|| AppError::Internal("ambiente da fonte não encontrado".into()))
    }

    async fn instance(&self, spec: &BindingSpec) -> AppResult<InstanceView> {
        self.inventory
            .get_instance(spec.service_instance_id)
            .await?
            .ok_or_else(|| AppError::Validation("instância consumidora não gerenciada".into()))
    }

    /// Serviços de banco e buckets de cada ambiente do projeto no Railway.
    pub async fn candidates(&self, project_id: ProjectId) -> AppResult<Vec<EnvironmentCandidates>> {
        let project = self.project(project_id).await?;
        let cred = self.credentials.active().await?;
        let result = self
            .railway
            .get_project(&cred.token, &project.railway_project_id)
            .await;
        let detail = self
            .credentials
            .check(&cred, result)
            .await?
            .ok_or_else(|| AppError::NotFound("projeto não encontrado no Railway".into()))?;
        let result = self
            .railway
            .list_buckets(&cred.token, &project.railway_project_id)
            .await;
        let buckets = self.credentials.check(&cred, result).await?;
        let mut out = Vec::with_capacity(detail.environments.len());
        for env in detail.environments {
            let result = self.railway.service_images(&cred.token, &env.id).await;
            let databases = self
                .credentials
                .check(&cred, result)
                .await?
                .into_iter()
                .map(|s| DatabaseCandidate {
                    suggested_engine: s.image.as_deref().and_then(DatabaseEngine::from_image),
                    railway_service_id: s.service_id,
                    name: s.service_name,
                    image: s.image,
                })
                .collect();
            out.push(EnvironmentCandidates {
                railway_environment_id: env.id,
                name: env.name,
                databases,
                buckets: buckets.clone(),
            });
        }
        Ok(out)
    }

    pub async fn create_source(&self, input: NewSource) -> AppResult<SecretSource> {
        let project = self.project(input.project_id).await?;
        let cred = self.credentials.active().await?;
        let result = self
            .railway
            .get_project(&cred.token, &project.railway_project_id)
            .await;
        let detail = self
            .credentials
            .check(&cred, result)
            .await?
            .ok_or_else(|| AppError::NotFound("projeto não encontrado no Railway".into()))?;
        let railway_env = detail
            .environments
            .iter()
            .find(|e| e.id == input.railway_environment_id)
            .ok_or_else(|| AppError::Validation("ambiente não pertence ao projeto".into()))?;
        let service_name = |id: &RailwayServiceId| {
            detail
                .services
                .iter()
                .find(|s| &s.id == id)
                .map(|s| s.name.clone())
                .ok_or_else(|| AppError::Validation("serviço não pertence ao projeto".into()))
        };
        let mut target = input.target.validate().map_err(config_error)?;
        let railway_name = match &mut target {
            SourceTarget::Database {
                railway_service_id, ..
            } => service_name(railway_service_id)?,
            SourceTarget::Custom {
                railway_service_id,
                service_name: name,
                variable_name,
                ..
            } => {
                *name = service_name(railway_service_id)?;
                format!("{name} · {variable_name}")
            }
            SourceTarget::Bucket { railway_bucket_id } => {
                let result = self
                    .railway
                    .list_buckets(&cred.token, &project.railway_project_id)
                    .await;
                self.credentials
                    .check(&cred, result)
                    .await?
                    .into_iter()
                    .find(|b| &b.id == railway_bucket_id)
                    .map(|b| b.name)
                    .ok_or_else(|| AppError::Validation("bucket não pertence ao projeto".into()))?
            }
        };
        let env = Environment::new(
            project.id,
            railway_env.id.clone(),
            &railway_env.name,
            railway_env.is_ephemeral,
        )
        .map_err(|e| AppError::Validation(e.to_string()))?;
        let env = self.inventory.upsert_environment(&env).await?;
        let name = input
            .display_name
            .filter(|n| !n.trim().is_empty())
            .unwrap_or(railway_name);
        let source = SecretSource::new(project.id, env.id, &name, target, self.clock.now())
            .map_err(config_error)?;
        match self.sources.insert(&source).await {
            Err(RepoError::Conflict(_)) => Err(AppError::Conflict(
                "este serviço, bucket ou variável já é uma fonte de segredo neste ambiente".into(),
            )),
            other => other.map(|()| source).map_err(Into::into),
        }
    }

    async fn summary(
        &self,
        source: SecretSource,
        last: Option<SecretRotation>,
    ) -> AppResult<SourceSummary> {
        let project = self.project(source.project_id).await?;
        let env = self.environment(&source).await?;
        let binding_count = self.sources.list_bindings(source.id).await?.len();
        Ok(SourceSummary {
            project_name: project.shown_name().to_owned(),
            environment_name: env.name,
            railway_environment_id: env.railway_environment_id,
            binding_count,
            last_rotation: last,
            source,
        })
    }

    pub async fn list(&self) -> AppResult<Vec<SourceSummary>> {
        let mut latest: HashMap<SecretSourceId, SecretRotation> = self
            .rotations
            .latest_by_source()
            .await?
            .into_iter()
            .filter_map(|r| Some((r.source_id?, r)))
            .collect();
        let mut out = Vec::new();
        for source in self.sources.list().await? {
            let last = latest.remove(&source.id);
            out.push(self.summary(source, last).await?);
        }
        Ok(out)
    }

    pub async fn get(&self, id: SecretSourceId) -> AppResult<SourceDetail> {
        let source = self.source(id).await?;
        let last = self
            .rotations
            .list(id, 1, 1)
            .await?
            .items
            .into_iter()
            .next();
        let summary = self.summary(source, last).await?;
        let mut bindings = Vec::new();
        for binding in self.sources.list_bindings(id).await? {
            let view = self.instance(&binding.spec).await?;
            bindings.push(BindingView {
                project_name: view.project.shown_name().to_owned(),
                service_name: view.service.name,
                environment_name: view.environment.name,
                observed_state: view.instance.observed_state,
                binding,
            });
        }
        Ok(SourceDetail { summary, bindings })
    }

    pub async fn update_source(
        &self,
        id: SecretSourceId,
        changes: SourceChanges,
    ) -> AppResult<SecretSource> {
        let mut source = self.source(id).await?;
        let now = self.clock.now();
        if let Some(name) = changes.display_name {
            source.rename(&name).map_err(config_error)?;
        }
        if let Some(engine) = changes.engine {
            source.set_engine(engine).map_err(config_error)?;
        }
        if let Some(generator) = changes.generator {
            source.set_generator(generator).map_err(config_error)?;
        }
        if let Some(schedule) = changes.schedule {
            source.schedule = schedule
                .map(|s| {
                    RotationSchedule::configure(source.schedule, s.interval_days, s.enabled, now)
                })
                .transpose()
                .map_err(config_error)?;
        }
        source.updated_at = now;
        self.sources.update(&source).await?;
        Ok(source)
    }

    pub async fn delete_source(&self, id: SecretSourceId) -> AppResult<()> {
        self.source(id).await?;
        if self.rotations.has_active(id).await? {
            return Err(AppError::Conflict(ACTIVE.into()));
        }
        self.sources.delete(id).await?;
        Ok(())
    }

    async fn checked_spec(
        &self,
        source: &SecretSource,
        spec: BindingSpec,
    ) -> AppResult<BindingSpec> {
        let spec = spec.validate(source.kind()).map_err(config_error)?;
        self.instance(&spec).await?;
        Ok(spec)
    }

    fn binding_conflict(err: RepoError) -> AppError {
        match err {
            RepoError::Conflict(_) => AppError::Conflict(
                "esta variável desta instância já é destino de um vínculo da fonte".into(),
            ),
            other => other.into(),
        }
    }

    pub async fn add_binding(
        &self,
        source_id: SecretSourceId,
        spec: BindingSpec,
    ) -> AppResult<SecretBinding> {
        let source = self.source(source_id).await?;
        let binding = SecretBinding {
            id: SecretBindingId::new(),
            source_id,
            spec: self.checked_spec(&source, spec).await?,
        };
        self.sources
            .insert_binding(&binding)
            .await
            .map_err(Self::binding_conflict)?;
        Ok(binding)
    }

    async fn binding(&self, id: SecretBindingId) -> AppResult<SecretBinding> {
        self.sources
            .get_binding(id)
            .await?
            .ok_or_else(|| AppError::NotFound("vínculo não encontrado".into()))
    }

    pub async fn update_binding(
        &self,
        id: SecretBindingId,
        spec: BindingSpec,
    ) -> AppResult<SecretBinding> {
        let mut binding = self.binding(id).await?;
        let source = self.source(binding.source_id).await?;
        binding.spec = self.checked_spec(&source, spec).await?;
        self.sources
            .update_binding(&binding)
            .await
            .map_err(Self::binding_conflict)?;
        Ok(binding)
    }

    pub async fn remove_binding(&self, id: SecretBindingId) -> AppResult<()> {
        self.binding(id).await?;
        self.sources.delete_binding(id).await?;
        Ok(())
    }

    /// Instâncias atuais do Railway por ambiente (uma leitura por ambiente).
    async fn read_states(
        &self,
        cred: &ActiveCredential,
        envs: Vec<RailwayEnvironmentId>,
    ) -> HashMap<RailwayEnvironmentId, Result<Vec<RailwayServiceInstance>, RailwayError>> {
        let mut out = HashMap::new();
        for env in envs {
            if out.contains_key(&env) {
                continue;
            }
            let read = self
                .railway
                .list_service_instances(&cred.token, &env)
                .await
                .map(Option::unwrap_or_default);
            out.insert(env, read);
        }
        out
    }

    fn state_of(
        reads: &HashMap<RailwayEnvironmentId, Result<Vec<RailwayServiceInstance>, RailwayError>>,
        env: &RailwayEnvironmentId,
        service: &RailwayServiceId,
    ) -> Option<(ObservedState, bool)> {
        let instances = reads.get(env)?.as_ref().ok()?;
        let snapshot = instances
            .iter()
            .find(|i| &i.service_id == service)
            .map(|i| &i.snapshot);
        let o = observe(snapshot);
        Some((o.state, o.not_found))
    }

    /// Lê os estados dos consumidores e persiste o plano (válido por `plan_ttl`).
    pub async fn plan(
        &self,
        source_id: SecretSourceId,
        kind: RotationKind,
    ) -> AppResult<SecretPlan> {
        let source = self.source(source_id).await?;
        let source_env = self.environment(&source).await?.railway_environment_id;
        let bindings = self.sources.list_bindings(source_id).await?;
        let cred = self.credentials.active().await?;
        let mut views = Vec::with_capacity(bindings.len());
        for b in &bindings {
            views.push(self.instance(&b.spec).await?);
        }
        let reads = self
            .read_states(
                &cred,
                views
                    .iter()
                    .map(|v| v.environment.railway_environment_id.clone())
                    .chain([source_env.clone()])
                    .collect(),
            )
            .await;
        for read in reads.values() {
            if let Err(RailwayError::Unauthorized) = read {
                self.credentials.mark_invalid(&cred).await;
                return Err(AppError::CredentialInvalid);
            }
        }

        let mut warnings = Vec::new();
        if bindings.is_empty() {
            warnings.push(format!(
                "{NO_BINDINGS}: só o segredo na origem será trocado"
            ));
        }
        let mut entries = Vec::with_capacity(bindings.len());
        for (b, view) in bindings.iter().zip(&views) {
            let (state, not_found) = Self::state_of(
                &reads,
                &view.environment.railway_environment_id,
                &view.service.railway_service_id,
            )
            .unwrap_or((ObservedState::Unknown, false));
            let mut warning = None;
            if not_found {
                warning = Some("instância consumidora não encontrada no Railway".to_owned());
            } else if b.spec.mode == BindingMode::Replace {
                if kind == RotationKind::Reapply {
                    warning = Some(REPLACE_ON_REAPPLY.to_owned());
                } else {
                    let vars = self
                        .railway
                        .service_variables(
                            &cred.token,
                            &view.project.railway_project_id,
                            &view.environment.railway_environment_id,
                            &view.service.railway_service_id,
                            true,
                        )
                        .await;
                    match vars {
                        Ok(vars) if !vars.contains_key(&b.spec.variable_name) => {
                            warning = Some(format!(
                                "a variável {} não existe: o modo replace vai falhar",
                                b.spec.variable_name
                            ));
                        }
                        Ok(_) => {}
                        Err(err) => {
                            warning = Some(format!(
                                "não foi possível ler a variável: {}",
                                railway_message(&err)
                            ));
                        }
                    }
                }
            }
            entries.push(PlanBinding {
                binding_id: b.id,
                service_instance_id: view.instance.id,
                project_name: view.project.shown_name().to_owned(),
                service_name: view.service.name.clone(),
                environment_name: view.environment.name.clone(),
                variable_name: b.spec.variable_name.clone(),
                mode: b.spec.mode,
                current_state: state,
                redeploy: redeploy_decision(state, not_found),
                warning,
            });
        }
        if reads.values().any(Result::is_err) {
            warnings.push("não foi possível ler o estado de alguns consumidores".into());
        }
        let now = self.clock.now();
        let ttl = chrono::Duration::from_std(self.config.plan_ttl)
            .map_err(|e| AppError::Internal(e.to_string()))?;
        let plan_source = match (&source.target, kind) {
            (
                SourceTarget::Custom {
                    railway_service_id,
                    service_name,
                    variable_name,
                    ..
                },
                RotationKind::Rotate,
            ) => {
                let (state, not_found) = Self::state_of(&reads, &source_env, railway_service_id)
                    .unwrap_or((ObservedState::Unknown, false));
                Some(PlanSource {
                    service_name: service_name.clone(),
                    variable_name: variable_name.clone(),
                    current_state: state,
                    redeploy: redeploy_decision(state, not_found),
                })
            }
            _ => None,
        };
        let plan = SecretPlan {
            id: SecretPlanId::new(),
            source_id,
            kind,
            source: plan_source,
            bindings: entries,
            warnings,
            created_at: now,
            expires_at: now + ttl,
        };
        self.rotations.save_plan(&plan).await?;
        Ok(plan)
    }

    /// Rotação e itens (pendentes) a partir da fonte e dos vínculos atuais.
    async fn prepare(
        &self,
        source: &SecretSource,
        bindings: &[SecretBinding],
        kind: RotationKind,
        trigger: RotationTrigger,
        requested_by: &str,
        plan_id: Option<SecretPlanId>,
    ) -> AppResult<(SecretRotation, Vec<SecretRotationItem>)> {
        let project = self.project(source.project_id).await?;
        let env = self.environment(source).await?;
        let rotation = SecretRotation {
            id: SecretRotationId::new(),
            source_id: Some(source.id),
            source_name: source.display_name.clone(),
            project_name: project.shown_name().to_owned(),
            environment_name: env.name,
            railway_project_id: project.railway_project_id,
            railway_environment_id: env.railway_environment_id,
            target: source.target.clone(),
            kind,
            trigger,
            requested_by: requested_by.to_owned(),
            plan_id,
            status: RotationStatus::Pending,
            error_message: None,
            created_at: self.clock.now(),
            started_at: None,
            finished_at: None,
        };
        let mut items = Vec::with_capacity(bindings.len() + 1);
        // Fonte personalizada: a própria variável de origem é o primeiro item, gravado
        // no reset e redeployado como os consumidores.
        if let SourceTarget::Custom {
            railway_service_id,
            service_name,
            variable_name,
            ..
        } = &source.target
        {
            items.push(SecretRotationItem {
                id: SecretRotationItemId::new(),
                rotation_id: rotation.id,
                binding_id: None,
                service_instance_id: None,
                project_name: rotation.project_name.clone(),
                service_name: service_name.clone(),
                environment_name: rotation.environment_name.clone(),
                railway_project_id: rotation.railway_project_id.clone(),
                railway_service_id: railway_service_id.clone(),
                railway_environment_id: rotation.railway_environment_id.clone(),
                variable_name: variable_name.clone(),
                mode: BindingMode::Value,
                field: Some(SecretField::Secret),
                template: None,
                write_result: StepResult::Pending,
                redeploy_result: StepResult::Pending,
                error_message: None,
            });
        }
        for b in bindings {
            let view = self.instance(&b.spec).await?;
            items.push(SecretRotationItem {
                id: SecretRotationItemId::new(),
                rotation_id: rotation.id,
                binding_id: Some(b.id),
                service_instance_id: Some(view.instance.id),
                project_name: view.project.shown_name().to_owned(),
                service_name: view.service.name,
                environment_name: view.environment.name,
                railway_project_id: view.project.railway_project_id,
                railway_service_id: view.service.railway_service_id,
                railway_environment_id: view.environment.railway_environment_id,
                variable_name: b.spec.variable_name.clone(),
                mode: b.spec.mode,
                field: b.spec.field,
                template: b.spec.template.clone(),
                write_result: StepResult::Pending,
                redeploy_result: StepResult::Pending,
                error_message: None,
            });
        }
        Ok((rotation, items))
    }

    fn spawn(self: &Arc<Self>, id: SecretRotationId) {
        let service = Arc::clone(self);
        let handle = tokio::spawn(async move { service.run(id).await });
        let mut workers = self.workers.lock().unwrap();
        workers.retain(|h| !h.is_finished());
        workers.push(handle);
    }

    /// Consome um plano confirmado, cria a rotação e a processa em segundo plano.
    pub async fn execute(
        self: &Arc<Self>,
        plan_id: SecretPlanId,
        requested_by: &str,
    ) -> AppResult<SecretRotationId> {
        let plan = self.rotations.get_plan(plan_id).await?.ok_or_else(|| {
            AppError::Validation("plano inexistente: gere e confirme um plano".into())
        })?;
        let source = self.source(plan.source_id).await?;
        let bindings = self.sources.list_bindings(source.id).await?;
        let planned: HashSet<_> = plan.bindings.iter().map(|b| b.binding_id).collect();
        let current: HashSet<_> = bindings.iter().map(|b| b.id).collect();
        if planned != current {
            return Err(AppError::Conflict(
                "os vínculos mudaram desde o plano: gere um novo plano".into(),
            ));
        }
        let (rotation, items) = self
            .prepare(
                &source,
                &bindings,
                plan.kind,
                RotationTrigger::Manual,
                requested_by,
                Some(plan_id),
            )
            .await?;
        match self
            .rotations
            .consume_plan(plan_id, self.clock.now(), &rotation, &items)
            .await?
        {
            SecretPlanOutcome::Created => {
                self.spawn(rotation.id);
                Ok(rotation.id)
            }
            SecretPlanOutcome::AlreadyConsumed(_) => {
                Err(AppError::Conflict("este plano já foi executado".into()))
            }
            SecretPlanOutcome::Expired => Err(AppError::Conflict(
                "o plano expirou: gere um novo plano".into(),
            )),
            SecretPlanOutcome::NotFound => Err(AppError::Validation("plano inexistente".into())),
            SecretPlanOutcome::Conflict => Err(AppError::Conflict(ACTIVE.into())),
        }
    }

    pub async fn get_rotation(
        &self,
        id: SecretRotationId,
    ) -> AppResult<(SecretRotation, Vec<SecretRotationItem>)> {
        self.rotations
            .get(id)
            .await?
            .ok_or_else(|| AppError::NotFound("rotação não encontrada".into()))
    }

    pub async fn history(
        &self,
        source: SecretSourceId,
        page: u32,
        per_page: u32,
    ) -> AppResult<Page<SecretRotation>> {
        self.source(source).await?;
        Ok(self
            .rotations
            .list(source, page.max(1), per_page.clamp(1, 100))
            .await?)
    }

    /// Rotações periódicas vencidas: dispara cada uma (sem plano) e recalcula a data.
    pub async fn process_due(self: &Arc<Self>, now: DateTime<Utc>) -> AppResult<DueReport> {
        let mut report = DueReport::default();
        for mut source in self.sources.due(now).await? {
            // A data avança antes de tudo: falhas não fazem a fonte disparar a cada tick.
            if let Some(schedule) = source.schedule.as_mut() {
                schedule.fired(now);
            }
            self.sources.update(&source).await?;
            match self.start_scheduled(&source).await {
                Ok(true) => report.started += 1,
                Ok(false) => report.skipped += 1,
                Err(err) => {
                    report.failed += 1;
                    tracing::error!(source = %source.id, %err, "falha ao disparar rotação periódica");
                }
            }
        }
        Ok(report)
    }

    /// `true` se a rotação foi iniciada; `false` se foi registrada como `skipped`.
    async fn start_scheduled(self: &Arc<Self>, source: &SecretSource) -> AppResult<bool> {
        let bindings = self.sources.list_bindings(source.id).await?;
        let (mut rotation, items) = self
            .prepare(
                source,
                &bindings,
                RotationKind::Rotate,
                RotationTrigger::Schedule,
                SCHEDULER_USER,
                None,
            )
            .await?;
        let skip_reason = if bindings.is_empty() {
            Some(NO_BINDINGS)
        } else if self.rotations.has_active(source.id).await? {
            Some(ACTIVE)
        } else {
            None
        };
        if let Some(reason) = skip_reason {
            return self.record_skipped(rotation, reason).await.map(|()| false);
        }
        match self.rotations.insert(&rotation, &items).await {
            Ok(()) => {
                self.spawn(rotation.id);
                Ok(true)
            }
            Err(RepoError::Conflict(_)) => {
                rotation.id = SecretRotationId::new();
                self.record_skipped(rotation, ACTIVE).await.map(|()| false)
            }
            Err(err) => Err(err.into()),
        }
    }

    async fn record_skipped(&self, mut rotation: SecretRotation, reason: &str) -> AppResult<()> {
        let now = self.clock.now();
        rotation.status = RotationStatus::Skipped;
        rotation.error_message = Some(reason.to_owned());
        rotation.started_at = Some(now);
        rotation.finished_at = Some(now);
        self.rotations.insert(&rotation, &[]).await?;
        Ok(())
    }

    /// Aguarda todas as rotações em andamento (testes e desligamento).
    pub async fn wait_idle(&self) {
        loop {
            let handles: Vec<_> = std::mem::take(&mut *self.workers.lock().unwrap());
            if handles.is_empty() {
                return;
            }
            for handle in handles {
                let _ = handle.await;
            }
        }
    }

    pub async fn run(self: Arc<Self>, id: SecretRotationId) {
        if let Err(err) = self.run_inner(id).await {
            tracing::error!(rotation = %id, %err, "falha ao processar rotação de segredo");
        }
    }

    async fn finish(
        &self,
        rotation: &mut SecretRotation,
        items: &mut [SecretRotationItem],
        failure: Option<String>,
    ) -> AppResult<()> {
        if let Some(message) = &failure {
            for item in items.iter_mut() {
                if item.write_result == StepResult::Pending {
                    item.write_result = StepResult::Failed;
                    item.redeploy_result = StepResult::Skipped;
                    item.error_message = Some(SOURCE_FAILED.into());
                    self.rotations.update_item(item).await?;
                }
            }
            rotation.error_message = Some(message.clone());
        }
        rotation.status = if failure.is_some() {
            RotationStatus::Failed
        } else {
            aggregate(items)
        };
        rotation.finished_at = Some(self.clock.now());
        self.rotations.update(rotation).await?;
        tracing::info!(
            rotation = %rotation.id,
            status = %rotation.status,
            items = items.len(),
            "rotação de segredo concluída"
        );
        Ok(())
    }

    /// Segredo atual na origem. Banco: variável de senha do motor; bucket: chaves S3.
    async fn read_secret(
        &self,
        cred: &ActiveCredential,
        rotation: &SecretRotation,
    ) -> Result<Material, RailwayError> {
        let mut material = Material::default();
        match &rotation.target {
            SourceTarget::Database {
                railway_service_id,
                engine,
            } => {
                let vars = self
                    .railway
                    .service_variables(
                        &cred.token,
                        &rotation.railway_project_id,
                        &rotation.railway_environment_id,
                        railway_service_id,
                        false,
                    )
                    .await?;
                if let Some(password) = engine
                    .password_variables()
                    .iter()
                    .find_map(|name| vars.get(*name))
                {
                    material.0.insert(SecretField::Password, password.clone());
                }
            }
            SourceTarget::Bucket { railway_bucket_id } => {
                if let Some(keys) = self
                    .railway
                    .bucket_keys(
                        &cred.token,
                        &rotation.railway_project_id,
                        &rotation.railway_environment_id,
                        railway_bucket_id,
                    )
                    .await?
                {
                    material
                        .0
                        .insert(SecretField::AccessKeyId, keys.access_key_id);
                    material
                        .0
                        .insert(SecretField::SecretAccessKey, keys.secret_access_key);
                }
            }
            SourceTarget::Custom {
                railway_service_id,
                variable_name,
                ..
            } => {
                let vars = self
                    .railway
                    .service_variables(
                        &cred.token,
                        &rotation.railway_project_id,
                        &rotation.railway_environment_id,
                        railway_service_id,
                        false,
                    )
                    .await?;
                if let Some(value) = vars.get(variable_name) {
                    material.0.insert(SecretField::Secret, value.clone());
                }
            }
        }
        Ok(material)
    }

    /// Acompanha a rotação HA até `DONE`, falha ou o tempo máximo.
    async fn wait_ha(
        &self,
        cred: &ActiveCredential,
        env: &RailwayEnvironmentId,
        service: &RailwayServiceId,
    ) -> Result<(), String> {
        let deadline = tokio::time::Instant::now() + self.config.ha_timeout;
        let mut wait = self.config.poll_interval;
        loop {
            tokio::time::sleep(wait).await;
            match self
                .railway
                .database_rotation_progress(&cred.token, env, service)
                .await
            {
                Ok(None) => return Ok(()),
                Ok(Some(p)) if p.error.is_some() || p.phase.eq_ignore_ascii_case("FAILED") => {
                    return Err(format!(
                        "a rotação no cluster falhou: {}",
                        p.error.unwrap_or(p.phase)
                    ));
                }
                Ok(Some(p)) if p.phase.eq_ignore_ascii_case("DONE") => return Ok(()),
                Ok(Some(_)) => {}
                Err(err) => {
                    tracing::warn!(%err, "falha ao consultar progresso da rotação HA");
                }
            }
            if tokio::time::Instant::now() >= deadline {
                return Err("a rotação no cluster não terminou a tempo".into());
            }
            wait = (wait * 2).min(self.config.poll_max_interval);
        }
    }

    /// Reset na origem. Em resultado incerto, só segue se constatar a troca.
    async fn reset(
        &self,
        cred: &ActiveCredential,
        rotation: &SecretRotation,
        old: &Material,
    ) -> Result<Material, String> {
        let project = &rotation.railway_project_id;
        let env = &rotation.railway_environment_id;
        let mut generated: Option<SecretValue> = None;
        let result = match &rotation.target {
            SourceTarget::Database {
                railway_service_id,
                engine,
            } => {
                match self
                    .railway
                    .reset_database_password(
                        &cred.token,
                        env,
                        railway_service_id,
                        engine.database_type(),
                    )
                    .await
                {
                    Ok(reset) => {
                        if reset.in_progress {
                            self.wait_ha(cred, env, railway_service_id).await?;
                        }
                        Ok(Material(HashMap::from([(
                            SecretField::Password,
                            reset.new_password,
                        )])))
                    }
                    Err(err) => Err(err),
                }
            }
            SourceTarget::Bucket { railway_bucket_id } => self
                .railway
                .reset_bucket_keys(&cred.token, project, env, railway_bucket_id)
                .await
                .map(|keys| {
                    Material(HashMap::from([
                        (SecretField::AccessKeyId, keys.access_key_id),
                        (SecretField::SecretAccessKey, keys.secret_access_key),
                    ]))
                }),
            // Personalizada: o valor é gerado aqui e gravado na variável de origem.
            SourceTarget::Custom {
                railway_service_id,
                variable_name,
                generator,
                ..
            } => {
                let value = SecretValue::new(generator.generate(|n| rand::random_range(0..n)));
                generated = Some(value.clone());
                self.railway
                    .upsert_variable(
                        &cred.token,
                        project,
                        env,
                        railway_service_id,
                        variable_name,
                        &value,
                    )
                    .await
                    .map(|()| Material(HashMap::from([(SecretField::Secret, value)])))
            }
        };
        match result {
            Ok(material) => Ok(material),
            Err(RailwayError::Uncertain(op)) => {
                let key = match rotation.target {
                    SourceTarget::Database { .. } => SecretField::Password,
                    SourceTarget::Bucket { .. } => SecretField::AccessKeyId,
                    SourceTarget::Custom { .. } => SecretField::Secret,
                };
                let current = self
                    .read_secret(cred, rotation)
                    .await
                    .map_err(|e| format!("resultado incerto ({op}) e leitura falhou: {e}"))?;
                let changed = match (&generated, old.get(key), current.get(key)) {
                    // Valor gerado aqui: confere se é o que está gravado.
                    (Some(value), _, Some(now)) => value.expose() == now,
                    (None, Some(before), Some(now)) => before != now,
                    _ => false,
                };
                match changed {
                    true => Ok(current),
                    false => Err(format!(
                        "resultado incerto: o Railway não respondeu a tempo à {op} e a troca \
                         não foi constatada"
                    )),
                }
            }
            Err(err) => Err(redact(
                &railway_message(&err),
                generated.as_ref().map(SecretValue::expose),
            )),
        }
    }

    async fn run_inner(self: &Arc<Self>, id: SecretRotationId) -> AppResult<()> {
        let (mut rotation, mut items) = self.get_rotation(id).await?;
        rotation.status = RotationStatus::Running;
        rotation.started_at = Some(self.clock.now());
        self.rotations.update(&rotation).await?;

        let cred = match self.credentials.active().await {
            Ok(cred) => cred,
            Err(err) => {
                return self
                    .finish(&mut rotation, &mut items, Some(err.to_string()))
                    .await;
            }
        };
        let mut sensitive = Sensitive::default();

        // 1. Segredo atual na origem (comparação em resultado incerto, `replace` e
        //    reaplicação).
        let old = match self.read_secret(&cred, &rotation).await {
            Ok(old) => old,
            Err(err) => {
                let message = format!(
                    "não foi possível ler o segredo atual da origem: {}",
                    railway_message(&err)
                );
                return self.finish(&mut rotation, &mut items, Some(message)).await;
            }
        };
        sensitive.add(old.values());

        // 2. Valor atual (não renderizado) das variáveis `replace`.
        let mut current: HashMap<SecretRotationItemId, SecretValue> = HashMap::new();
        if rotation.kind == RotationKind::Rotate {
            let mut cache: HashMap<(RailwayEnvironmentId, RailwayServiceId), _> = HashMap::new();
            for item in items.iter_mut().filter(|i| i.mode == BindingMode::Replace) {
                let key = (
                    item.railway_environment_id.clone(),
                    item.railway_service_id.clone(),
                );
                if !cache.contains_key(&key) {
                    let read = self
                        .railway
                        .service_variables(
                            &cred.token,
                            &item.railway_project_id,
                            &item.railway_environment_id,
                            &item.railway_service_id,
                            true,
                        )
                        .await;
                    cache.insert(key.clone(), read);
                }
                match &cache[&key] {
                    Ok(vars) => {
                        if let Some(value) = vars.get(&item.variable_name) {
                            sensitive.add([value.expose()]);
                            current.insert(item.id, value.clone());
                        }
                    }
                    Err(err) => {
                        item.write_result = StepResult::Failed;
                        item.redeploy_result = StepResult::Skipped;
                        item.error_message = Some(format!(
                            "não foi possível ler a variável: {}",
                            railway_message(err)
                        ));
                        self.rotations.update_item(item).await?;
                    }
                }
            }
        }

        // 3. Novo segredo: reset na origem ou, na reaplicação, o atual.
        let new = match rotation.kind {
            RotationKind::Rotate => match self.reset(&cred, &rotation, &old).await {
                Ok(new) => new,
                Err(message) => {
                    let message = sensitive.clean(&message);
                    return self.finish(&mut rotation, &mut items, Some(message)).await;
                }
            },
            RotationKind::Reapply => {
                if old.0.is_empty() {
                    let message = "segredo atual não encontrado na origem".to_owned();
                    return self.finish(&mut rotation, &mut items, Some(message)).await;
                }
                old.clone()
            }
        };
        sensitive.add(new.values());

        // Item da variável de origem (fonte personalizada): já gravado no reset; na
        // reaplicação a origem não muda.
        for item in items.iter_mut().filter(|i| i.binding_id.is_none()) {
            if rotation.kind == RotationKind::Rotate {
                item.write_result = StepResult::Succeeded;
            } else {
                item.write_result = StepResult::Skipped;
                item.redeploy_result = StepResult::Skipped;
                item.error_message = Some(SOURCE_UNCHANGED.into());
            }
            self.rotations.update_item(item).await?;
        }

        // 4. Gravação das variáveis, uma a uma, sem deploy automático.
        for item in items.iter_mut() {
            if item.write_result != StepResult::Pending {
                continue;
            }
            if rotation.kind == RotationKind::Reapply && item.mode == BindingMode::Replace {
                item.write_result = StepResult::Skipped;
                item.redeploy_result = StepResult::Skipped;
                item.error_message = Some(REPLACE_ON_REAPPLY.into());
                self.rotations.update_item(item).await?;
                continue;
            }
            let built = build_value(
                item.rule(),
                |f| new.get(f),
                |f| old.get(f),
                current.get(&item.id).map(SecretValue::expose),
            );
            let result = match built {
                Ok(value) => {
                    let value = SecretValue::new(value);
                    sensitive.add([value.expose()]);
                    self.railway
                        .upsert_variable(
                            &cred.token,
                            &item.railway_project_id,
                            &item.railway_environment_id,
                            &item.railway_service_id,
                            &item.variable_name,
                            &value,
                        )
                        .await
                        .map_err(|e| sensitive.clean(&railway_message(&e)))
                }
                Err(err) => Err(err.to_string()),
            };
            match result {
                Ok(()) => item.write_result = StepResult::Succeeded,
                Err(message) => {
                    item.write_result = StepResult::Failed;
                    item.redeploy_result = StepResult::Skipped;
                    item.error_message = Some(message);
                }
            }
            self.rotations.update_item(item).await?;
        }

        // 5. Um redeploy por instância com variável gravada e em execução.
        let written: BTreeMap<(RailwayEnvironmentId, RailwayServiceId), Vec<usize>> = items
            .iter()
            .enumerate()
            .filter(|(_, i)| i.write_result == StepResult::Succeeded)
            .fold(BTreeMap::new(), |mut acc, (index, i)| {
                acc.entry((
                    i.railway_environment_id.clone(),
                    i.railway_service_id.clone(),
                ))
                .or_insert_with(Vec::new)
                .push(index);
                acc
            });
        let reads = self
            .read_states(&cred, written.keys().map(|(env, _)| env.clone()).collect())
            .await;
        for ((env, service), indexes) in &written {
            let (result, message) = match Self::state_of(&reads, env, service) {
                None => (
                    StepResult::Failed,
                    Some("estado da instância não pôde ser lido: redeploy não feito".to_owned()),
                ),
                Some((state, not_found)) => match redeploy_decision(state, not_found) {
                    RedeployDecision::Redeploy => match self
                        .railway
                        .redeploy_service_instance(&cred.token, env, service)
                        .await
                    {
                        Ok(()) => (StepResult::Succeeded, None),
                        Err(err) => (
                            StepResult::Failed,
                            Some(
                                sensitive
                                    .clean(&format!("redeploy falhou: {}", railway_message(&err))),
                            ),
                        ),
                    },
                    RedeployDecision::SkipNotRunning => {
                        (StepResult::Skipped, Some(NOT_RUNNING.to_owned()))
                    }
                    RedeployDecision::SkipUnknown => {
                        (StepResult::Skipped, Some(UNKNOWN_STATE.to_owned()))
                    }
                },
            };
            for &index in indexes {
                let item = &mut items[index];
                item.redeploy_result = result;
                item.error_message = message.clone();
                self.rotations.update_item(item).await?;
            }
        }
        for item in items.iter_mut() {
            if item.redeploy_result == StepResult::Pending {
                item.redeploy_result = StepResult::Skipped;
                item.error_message.get_or_insert_with(|| NOT_WRITTEN.into());
                self.rotations.update_item(item).await?;
            }
        }

        self.finish(&mut rotation, &mut items, None).await
    }
}
