//! Portas de persistência, criptografia e relógio.

use async_trait::async_trait;
use chrono::{DateTime, Utc};
use domain::catalog::{Environment, Project, Service, ServiceInstance};
use domain::credential::{CredentialMetadata, CredentialStatus};
use domain::deployment::DeploymentStatus;
use domain::ids::{
    CredentialId, EnvironmentId, OperationId, PlanId, ProjectId, RailwayDeploymentId,
    RailwayEnvironmentId, RailwayProjectId, RailwayServiceId, ScheduleId, ScheduledActionId,
    SecretBindingId, SecretPlanId, SecretRotationId, SecretSourceId, ServiceId, ServiceInstanceId,
    UserId,
};
use domain::operation::{
    ItemResult, Operation, OperationItem, OperationScope, OperationStatus, OperationTrigger, Plan,
};
use domain::power::PowerKind;
use domain::schedule::{Schedule, ScheduleRun};
use domain::scheduled_action::{ScheduledAction, ScheduledActionStatus};
use domain::secrets::{
    SecretBinding, SecretPlan, SecretRotation, SecretRotationItem, SecretSource,
};
use domain::state::ObservedState;
use domain::user::{Role, User};
use serde::Serialize;

use crate::railway::RailwayToken;

#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum RepoError {
    #[error("conflito: {0}")]
    Conflict(String),
    #[error("registro não encontrado")]
    NotFound,
    #[error("erro de banco de dados: {0}")]
    Database(String),
}

pub type RepoResult<T> = Result<T, RepoError>;

pub trait Clock: Send + Sync {
    fn now(&self) -> DateTime<Utc>;
}

#[derive(Debug, Clone, Copy, Default)]
pub struct SystemClock;

impl Clock for SystemClock {
    fn now(&self) -> DateTime<Utc> {
        Utc::now()
    }
}

/// Token cifrado como gravado no banco.
#[derive(Clone, PartialEq, Eq)]
pub struct SealedSecret {
    pub ciphertext: Vec<u8>,
    pub nonce: Vec<u8>,
    pub key_version: i64,
}

impl std::fmt::Debug for SealedSecret {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("SealedSecret")
            .field("key_version", &self.key_version)
            .finish_non_exhaustive()
    }
}

#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum CipherError {
    #[error("chave mestra não configurada")]
    MissingKey,
    #[error("credencial indecifrável com a chave mestra atual")]
    Undecipherable,
    #[error("falha ao cifrar a credencial")]
    Encrypt,
}

pub trait CredentialCipher: Send + Sync {
    fn seal(&self, id: CredentialId, token: &RailwayToken) -> Result<SealedSecret, CipherError>;
    fn open(&self, id: CredentialId, sealed: &SealedSecret) -> Result<RailwayToken, CipherError>;
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct StoredCredential {
    pub metadata: CredentialMetadata,
    pub sealed: SealedSecret,
}

#[async_trait]
pub trait CredentialRepository: Send + Sync {
    async fn get(&self) -> RepoResult<Option<StoredCredential>>;
    /// Substitui a credencial (há no máximo uma) e reatribui os projetos a ela.
    async fn replace(&self, credential: &StoredCredential) -> RepoResult<()>;
    /// Apaga o valor cifrado; projetos e histórico permanecem.
    async fn delete(&self) -> RepoResult<()>;
    async fn set_status(
        &self,
        id: CredentialId,
        status: CredentialStatus,
        validated_at: Option<DateTime<Utc>>,
    ) -> RepoResult<()>;
}

#[async_trait]
pub trait ProjectRepository: Send + Sync {
    /// `Conflict` se o Railway Project ID já estiver cadastrado.
    async fn insert(&self, project: &Project) -> RepoResult<()>;
    async fn get(&self, id: ProjectId) -> RepoResult<Option<Project>>;
    async fn find_by_railway_id(&self, id: &RailwayProjectId) -> RepoResult<Option<Project>>;
    async fn list(&self) -> RepoResult<Vec<Project>>;
    async fn update(&self, project: &Project) -> RepoResult<()>;
    /// Remove com cascata local; `Conflict` se houver item ativo em alguma instância.
    async fn delete(&self, id: ProjectId) -> RepoResult<()>;
}

/// Instância com o contexto necessário para exibir, planejar e auditar.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct InstanceView {
    pub instance: ServiceInstance,
    pub project: Project,
    pub service: Service,
    pub environment: Environment,
}

/// Leitura atual de uma instância.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct InstanceObservation {
    pub state: ObservedState,
    pub not_found: bool,
    pub latest_deployment_id: Option<RailwayDeploymentId>,
    pub latest_deployment_status: Option<DeploymentStatus>,
    pub custom_domains: Vec<String>,
    pub observed_at: DateTime<Utc>,
}

#[async_trait]
pub trait InventoryRepository: Send + Sync {
    /// Insere ou atualiza (por Railway ID) e retorna o registro local.
    async fn upsert_environment(&self, env: &Environment) -> RepoResult<Environment>;
    async fn upsert_service(&self, service: &Service) -> RepoResult<Service>;
    /// `Conflict` se o par serviço × ambiente já existir.
    async fn insert_instance(&self, instance: &ServiceInstance) -> RepoResult<()>;

    async fn list_environments(&self, project: ProjectId) -> RepoResult<Vec<Environment>>;
    async fn list_services(&self, project: ProjectId) -> RepoResult<Vec<Service>>;
    async fn find_environment(
        &self,
        project: ProjectId,
        id: &RailwayEnvironmentId,
    ) -> RepoResult<Option<Environment>>;
    async fn find_service(
        &self,
        project: ProjectId,
        id: &RailwayServiceId,
    ) -> RepoResult<Option<Service>>;

    async fn list_instances(&self, project: Option<ProjectId>) -> RepoResult<Vec<InstanceView>>;
    async fn get_instance(&self, id: ServiceInstanceId) -> RepoResult<Option<InstanceView>>;

    /// `Conflict` se houver item ativo sobre a instância.
    async fn delete_instance(&self, id: ServiceInstanceId) -> RepoResult<()>;
    /// Remove o serviço e suas instâncias; `Conflict` se alguma estiver em operação.
    async fn delete_service(&self, id: ServiceId) -> RepoResult<()>;
    async fn rename_environment(&self, id: EnvironmentId, name: &str) -> RepoResult<()>;
    async fn rename_service(&self, id: ServiceId, name: &str) -> RepoResult<()>;

    async fn record_observation(
        &self,
        id: ServiceInstanceId,
        observation: &InstanceObservation,
    ) -> RepoResult<()>;
    /// Mantém o último estado e marca a tentativa como falha (frescor `unavailable`).
    async fn record_sync_error(&self, ids: &[ServiceInstanceId], error: &str) -> RepoResult<()>;
}

/// Situação de um plano ao ser consumido.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ConsumeOutcome {
    Created {
        operation_id: OperationId,
        conflicts: Vec<ServiceInstanceId>,
    },
    NotFound,
    Expired,
    AlreadyConsumed {
        operation_id: Option<OperationId>,
    },
    /// Operação individual em conflito com outra ativa: nada foi criado.
    Conflict,
}

#[async_trait]
pub trait PlanRepository: Send + Sync {
    async fn save(&self, plan: &Plan) -> RepoResult<()>;
    async fn get(&self, id: PlanId) -> RepoResult<Option<Plan>>;
    /// Consome o plano e cria operação e itens numa única transação.
    /// Itens em conflito com operação ativa viram `skipped` ("operação em andamento"),
    /// exceto em escopo `instance`, que é recusado por inteiro.
    async fn consume(
        &self,
        plan_id: PlanId,
        now: DateTime<Utc>,
        operation: &Operation,
        items: &[OperationItem],
    ) -> RepoResult<ConsumeOutcome>;
}

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct HistoryFilter {
    pub railway_project_id: Option<RailwayProjectId>,
    pub railway_service_id: Option<RailwayServiceId>,
    pub environment_name: Option<String>,
    pub kind: Option<PowerKind>,
    pub result: Option<ItemResult>,
    pub trigger: Option<OperationTrigger>,
    pub from: Option<DateTime<Utc>>,
    pub to: Option<DateTime<Utc>>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Page<T> {
    pub items: Vec<T>,
    pub total: u64,
    pub page: u32,
    pub per_page: u32,
}

/// Item do histórico com os dados da operação.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct HistoryEntry {
    pub item: OperationItem,
    pub kind: PowerKind,
    pub scope: OperationScope,
    pub requested_by: String,
    pub trigger: OperationTrigger,
    pub schedule_name: Option<String>,
    pub scheduled_action_label: Option<String>,
    pub operation_status: OperationStatus,
    pub created_at: DateTime<Utc>,
}

#[async_trait]
pub trait OperationRepository: Send + Sync {
    async fn get(&self, id: OperationId) -> RepoResult<Option<(Operation, Vec<OperationItem>)>>;
    async fn find_by_plan(&self, plan: PlanId) -> RepoResult<Option<OperationId>>;
    async fn update_item(&self, item: &OperationItem) -> RepoResult<()>;
    async fn update_status(
        &self,
        id: OperationId,
        status: OperationStatus,
        started_at: Option<DateTime<Utc>>,
        finished_at: Option<DateTime<Utc>>,
    ) -> RepoResult<()>;
    /// Itens `pending|running|verifying` → `interrupted` e operações finalizadas.
    async fn interrupt_unfinished(&self, now: DateTime<Utc>) -> RepoResult<u64>;
    async fn history(
        &self,
        filter: &HistoryFilter,
        page: u32,
        per_page: u32,
    ) -> RepoResult<Page<HistoryEntry>>;
    async fn recent(&self, limit: u32) -> RepoResult<Vec<(Operation, Vec<OperationItem>)>>;
    async fn active_instance_ids(&self) -> RepoResult<Vec<ServiceInstanceId>>;
}

/// Dono de uma sessão válida, resolvido a cada requisição.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SessionOwner {
    /// Usuário definido no ambiente.
    Master,
    /// Usuário cadastrado e ativo, com o papel atual.
    User { username: String, role: Role },
}

#[async_trait]
pub trait SessionRepository: Send + Sync {
    /// `user_id` nulo cria a sessão do master.
    async fn create(
        &self,
        id_hash: &str,
        user_id: Option<UserId>,
        created_at: DateTime<Utc>,
        expires_at: DateTime<Utc>,
    ) -> RepoResult<()>;
    /// Dono da sessão, ou `None` se expirada, inexistente ou de usuário inativo.
    async fn resolve(&self, id_hash: &str, now: DateTime<Utc>) -> RepoResult<Option<SessionOwner>>;
    async fn delete(&self, id_hash: &str) -> RepoResult<()>;
    /// Encerra todas as sessões de um usuário (desativação, nova senha).
    async fn delete_for_user(&self, user_id: UserId) -> RepoResult<()>;
    async fn purge_expired(&self, now: DateTime<Utc>) -> RepoResult<u64>;
}

/// Hash de senhas de usuários (argon2 na implementação real).
pub trait PasswordHasher: Send + Sync {
    fn hash(&self, password: &str) -> Result<String, String>;
    fn verify(&self, password: &str, hash: &str) -> bool;
    /// Gasta o mesmo trabalho de `verify` quando o usuário não existe, para não
    /// revelar pelo tempo de resposta quais nomes estão cadastrados.
    fn verify_dummy(&self, password: &str);
}

/// Usuário com o hash da senha, só para autenticação.
#[derive(Debug, Clone)]
pub struct UserCredentials {
    pub user: User,
    pub password_hash: String,
}

#[async_trait]
pub trait UserRepository: Send + Sync {
    /// `Conflict` quando o nome (sem diferenciar maiúsculas) já existe.
    async fn insert(&self, user: &User, password_hash: &str) -> RepoResult<()>;
    async fn list(&self) -> RepoResult<Vec<User>>;
    async fn get(&self, id: UserId) -> RepoResult<Option<User>>;
    async fn find_credentials(&self, username_key: &str) -> RepoResult<Option<UserCredentials>>;
    /// `NotFound` quando o usuário não existe.
    async fn update(
        &self,
        id: UserId,
        role: Role,
        is_active: bool,
        now: DateTime<Utc>,
    ) -> RepoResult<()>;
    async fn set_password_hash(
        &self,
        id: UserId,
        password_hash: &str,
        now: DateTime<Utc>,
    ) -> RepoResult<()>;
    async fn delete(&self, id: UserId) -> RepoResult<()>;
}

#[async_trait]
pub trait ScheduleRepository: Send + Sync {
    async fn insert(&self, schedule: &Schedule) -> RepoResult<()>;
    /// Atualiza dados, janelas e instâncias selecionadas.
    async fn update(&self, schedule: &Schedule) -> RepoResult<()>;
    async fn get(&self, id: ScheduleId) -> RepoResult<Option<Schedule>>;
    /// Todas as agendas (ou só as de um projeto), por nome.
    async fn list(&self, project: Option<ProjectId>) -> RepoResult<Vec<Schedule>>;
    async fn delete(&self, id: ScheduleId) -> RepoResult<()>;
    /// Pausa agendas de instâncias selecionadas que ficaram sem nenhuma instância.
    async fn pause_without_targets(&self, reason: &str, now: DateTime<Utc>) -> RepoResult<u64>;
}

#[async_trait]
pub trait ScheduleRunRepository: Send + Sync {
    async fn last_evaluated(&self) -> RepoResult<Option<DateTime<Utc>>>;
    /// Numa transação: insere os registros (ignorando eventos já processados) e
    /// avança `last_evaluated_at`. Retorna só os registros inseridos agora.
    async fn record_tick(
        &self,
        runs: &[ScheduleRun],
        evaluated_at: DateTime<Utc>,
    ) -> RepoResult<Vec<ScheduleRun>>;
    async fn update(&self, run: &ScheduleRun) -> RepoResult<()>;
    /// Mais recentes primeiro.
    async fn list(
        &self,
        schedule: ScheduleId,
        page: u32,
        per_page: u32,
    ) -> RepoResult<Page<ScheduleRun>>;
    /// Registros `pending` (processo caiu antes de criar a operação) viram `failed`.
    async fn fail_pending(&self, message: &str, now: DateTime<Utc>) -> RepoResult<u64>;
}

#[async_trait]
pub trait ScheduledActionRepository: Send + Sync {
    async fn insert(&self, action: &ScheduledAction) -> RepoResult<()>;
    async fn get(&self, id: ScheduledActionId) -> RepoResult<Option<ScheduledAction>>;
    /// Pendentes primeiro (mais próxima antes), depois as demais (mais recente antes).
    async fn list(
        &self,
        status: Option<ScheduledActionStatus>,
        page: u32,
        per_page: u32,
    ) -> RepoResult<Page<ScheduledAction>>;
    /// Ações `pending` com instante até `now`, da mais antiga para a mais recente.
    async fn due(&self, now: DateTime<Utc>) -> RepoResult<Vec<ScheduledAction>>;
    /// `pending → processing` condicional: `true` só para quem a reivindicou.
    async fn claim(&self, id: ScheduledActionId) -> RepoResult<bool>;
    /// Grava a situação final de uma ação reivindicada.
    async fn finish(&self, action: &ScheduledAction) -> RepoResult<()>;
    /// `pending → cancelled`. `Err(situação atual)` se não estava pendente;
    /// `RepoError::NotFound` se não existe.
    async fn cancel(
        &self,
        id: ScheduledActionId,
        now: DateTime<Utc>,
    ) -> RepoResult<Result<ScheduledAction, ScheduledActionStatus>>;
    /// Ações `processing` (processo caiu no meio) viram `failed`.
    async fn fail_processing(&self, message: &str, now: DateTime<Utc>) -> RepoResult<u64>;
}

#[async_trait]
pub trait SecretSourceRepository: Send + Sync {
    /// `Conflict` se o serviço ou bucket já é fonte no mesmo ambiente.
    async fn insert(&self, source: &SecretSource) -> RepoResult<()>;
    async fn get(&self, id: SecretSourceId) -> RepoResult<Option<SecretSource>>;
    /// Todas as fontes, por nome.
    async fn list(&self) -> RepoResult<Vec<SecretSource>>;
    /// Atualiza nome, motor e agenda.
    async fn update(&self, source: &SecretSource) -> RepoResult<()>;
    /// Remove a fonte e seus vínculos; o histórico de rotações permanece.
    async fn delete(&self, id: SecretSourceId) -> RepoResult<()>;
    /// Fontes com rotação periódica ativa e vencida até `now`.
    async fn due(&self, now: DateTime<Utc>) -> RepoResult<Vec<SecretSource>>;

    /// `Conflict` se a mesma variável da mesma instância já é destino da fonte.
    async fn insert_binding(&self, binding: &SecretBinding) -> RepoResult<()>;
    async fn update_binding(&self, binding: &SecretBinding) -> RepoResult<()>;
    async fn get_binding(&self, id: SecretBindingId) -> RepoResult<Option<SecretBinding>>;
    async fn delete_binding(&self, id: SecretBindingId) -> RepoResult<()>;
    /// Vínculos da fonte, na ordem de criação.
    async fn list_bindings(&self, source: SecretSourceId) -> RepoResult<Vec<SecretBinding>>;
}

/// Situação de um plano de rotação ao ser consumido.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SecretPlanOutcome {
    Created,
    NotFound,
    Expired,
    AlreadyConsumed(Option<SecretRotationId>),
    /// Já existe rotação ativa para a fonte: nada foi criado.
    Conflict,
}

#[async_trait]
pub trait SecretRotationRepository: Send + Sync {
    async fn save_plan(&self, plan: &SecretPlan) -> RepoResult<()>;
    async fn get_plan(&self, id: SecretPlanId) -> RepoResult<Option<SecretPlan>>;
    /// Numa transação: consome o plano e cria a rotação e seus itens.
    async fn consume_plan(
        &self,
        plan: SecretPlanId,
        now: DateTime<Utc>,
        rotation: &SecretRotation,
        items: &[SecretRotationItem],
    ) -> RepoResult<SecretPlanOutcome>;
    /// Cria a rotação (sem plano). `Conflict` se a fonte já tem rotação ativa e a
    /// nova também é ativa.
    async fn insert(
        &self,
        rotation: &SecretRotation,
        items: &[SecretRotationItem],
    ) -> RepoResult<()>;
    async fn get(
        &self,
        id: SecretRotationId,
    ) -> RepoResult<Option<(SecretRotation, Vec<SecretRotationItem>)>>;
    async fn update(&self, rotation: &SecretRotation) -> RepoResult<()>;
    async fn update_item(&self, item: &SecretRotationItem) -> RepoResult<()>;
    /// Rotações da fonte, mais recentes primeiro.
    async fn list(
        &self,
        source: SecretSourceId,
        page: u32,
        per_page: u32,
    ) -> RepoResult<Page<SecretRotation>>;
    /// Rotação mais recente de cada fonte.
    async fn latest_by_source(&self) -> RepoResult<Vec<SecretRotation>>;
    /// A fonte tem rotação `pending|running`?
    async fn has_active(&self, source: SecretSourceId) -> RepoResult<bool>;
    /// Rotações e itens `pending|running` → `interrupted`.
    async fn interrupt_unfinished(&self, now: DateTime<Utc>) -> RepoResult<u64>;
}
