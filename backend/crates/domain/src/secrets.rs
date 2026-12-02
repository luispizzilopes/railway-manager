//! Rotação de segredos: fontes (bancos e buckets), vínculos com variáveis de
//! consumidores, montagem do novo valor, agenda periódica e registro das rotações
//! (change add-secret-rotation). Nenhum valor de segredo é guardado nestes tipos.

use chrono::{DateTime, Duration, Utc};
use serde::{Deserialize, Serialize};

use crate::catalog::{InvalidEntity, NAME_MAX, required_text};
use crate::ids::{
    EnvironmentId, ProjectId, RailwayBucketId, RailwayEnvironmentId, RailwayProjectId,
    RailwayServiceId, SecretBindingId, SecretPlanId, SecretRotationId, SecretRotationItemId,
    SecretSourceId, ServiceInstanceId,
};
use crate::operation::str_enum;
use crate::state::ObservedState;

/// Texto que substitui segredos em mensagens.
pub const REDACTED: &str = "[REDACTED]";
/// Limite do nome de variável e do template.
pub const VARIABLE_NAME_MAX: usize = 255;
pub const TEMPLATE_MAX: usize = 4000;
pub const INTERVAL_DAYS_MIN: u16 = 1;
pub const INTERVAL_DAYS_MAX: u16 = 365;
pub const SECRET_LENGTH_MIN: u16 = 16;
pub const SECRET_LENGTH_MAX: u16 = 256;
pub const SECRET_LENGTH_DEFAULT: u16 = 48;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SourceKind {
    Database,
    Bucket,
    /// Variável de um serviço qualquer (ex.: `JWT_SECRET`), com valor gerado aqui.
    Custom,
}

str_enum!(SourceKind { Database => "database", Bucket => "bucket", Custom => "custom" });

impl SourceKind {
    /// Campos de segredo disponíveis para vínculos.
    pub fn fields(self) -> &'static [SecretField] {
        match self {
            Self::Database => &[SecretField::Password],
            Self::Bucket => &[SecretField::AccessKeyId, SecretField::SecretAccessKey],
            Self::Custom => &[SecretField::Secret],
        }
    }
}

/// Alfabeto do valor gerado para fontes personalizadas.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SecretCharset {
    /// Letras e dígitos: seguro em URLs, connection strings e shells.
    Alphanumeric,
    Hex,
}

str_enum!(SecretCharset { Alphanumeric => "alphanumeric", Hex => "hex" });

impl SecretCharset {
    fn alphabet(self) -> &'static [u8] {
        match self {
            Self::Alphanumeric => b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789",
            Self::Hex => b"0123456789abcdef",
        }
    }
}

/// Como gerar o novo valor de uma fonte personalizada.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct SecretGenerator {
    pub length: u16,
    pub charset: SecretCharset,
}

impl Default for SecretGenerator {
    fn default() -> Self {
        Self {
            length: SECRET_LENGTH_DEFAULT,
            charset: SecretCharset::Alphanumeric,
        }
    }
}

impl SecretGenerator {
    pub fn validate(self) -> Result<Self, InvalidSecretConfig> {
        if (SECRET_LENGTH_MIN..=SECRET_LENGTH_MAX).contains(&self.length) {
            Ok(self)
        } else {
            Err(InvalidSecretConfig::Length)
        }
    }

    /// Gera o valor. `pick(n)` devolve um índice aleatório uniforme em `0..n`, vindo
    /// de um gerador criptograficamente seguro.
    pub fn generate(self, mut pick: impl FnMut(usize) -> usize) -> String {
        let alphabet = self.charset.alphabet();
        (0..self.length)
            .map(|_| char::from(alphabet[pick(alphabet.len()) % alphabet.len()]))
            .collect()
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum DatabaseEngine {
    Postgres,
    Mysql,
    Redis,
    Mongo,
}

str_enum!(DatabaseEngine { Postgres => "postgres", Mysql => "mysql", Redis => "redis", Mongo => "mongo" });

impl DatabaseEngine {
    /// Motor sugerido a partir da imagem do serviço no Railway.
    pub fn from_image(image: &str) -> Option<Self> {
        let name = image.rsplit('/').next().unwrap_or(image);
        let name = name.split([':', '@']).next().unwrap_or(name).to_lowercase();
        let has = |needles: &[&str]| needles.iter().any(|n| name.contains(n));
        if has(&["postgres", "postgis", "timescale"]) {
            Some(Self::Postgres)
        } else if has(&["mysql", "mariadb"]) {
            Some(Self::Mysql)
        } else if has(&["redis", "valkey"]) {
            Some(Self::Redis)
        } else if has(&["mongo"]) {
            Some(Self::Mongo)
        } else {
            None
        }
    }

    /// Valor de `databaseType` em `databasePasswordReset`. A confirmar no spike
    /// (tarefa 1.1 da change add-secret-rotation).
    pub fn database_type(self) -> &'static str {
        self.as_str()
    }

    /// Variáveis do serviço de banco que guardam a senha atual, em ordem de preferência.
    pub fn password_variables(self) -> &'static [&'static str] {
        match self {
            Self::Postgres => &["PGPASSWORD", "POSTGRES_PASSWORD"],
            Self::Mysql => &["MYSQLPASSWORD", "MYSQL_ROOT_PASSWORD"],
            Self::Redis => &["REDISPASSWORD", "REDIS_PASSWORD"],
            Self::Mongo => &["MONGOPASSWORD", "MONGO_INITDB_ROOT_PASSWORD"],
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SecretField {
    Password,
    AccessKeyId,
    SecretAccessKey,
    /// Valor da variável de uma fonte personalizada.
    Secret,
}

str_enum!(SecretField {
    Password => "password",
    AccessKeyId => "access_key_id",
    SecretAccessKey => "secret_access_key",
    Secret => "secret",
});

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum BindingMode {
    Value,
    Template,
    Replace,
}

str_enum!(BindingMode { Value => "value", Template => "template", Replace => "replace" });

#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum InvalidSecretConfig {
    #[error(transparent)]
    Entity(#[from] InvalidEntity),
    #[error("nome de variável inválido: '{0}' (use letras, dígitos e '_', sem começar por dígito)")]
    VariableName(String),
    #[error("o modo {0} exige um campo do segredo")]
    MissingField(BindingMode),
    #[error("o campo {0} não existe em fontes do tipo {1}")]
    FieldNotInKind(SecretField, SourceKind),
    #[error("o template deve conter ao menos um placeholder do segredo")]
    TemplateWithoutPlaceholder,
    #[error("placeholder desconhecido no template: {{{{{0}}}}}")]
    UnknownPlaceholder(String),
    #[error("placeholder {{{{{0}}}}} não existe em fontes do tipo {1}")]
    PlaceholderNotInKind(SecretField, SourceKind),
    #[error("placeholder sem fechamento '}}}}' no template")]
    UnclosedPlaceholder,
    #[error("o template excede {TEMPLATE_MAX} caracteres")]
    TemplateTooLong,
    #[error("o modo template exige um template")]
    MissingTemplate,
    #[error("o intervalo deve ficar entre {INTERVAL_DAYS_MIN} e {INTERVAL_DAYS_MAX} dias")]
    Interval,
    #[error("só fontes de banco têm motor")]
    Engine,
    #[error(
        "o tamanho do valor gerado deve ficar entre {SECRET_LENGTH_MIN} e {SECRET_LENGTH_MAX} caracteres"
    )]
    Length,
    #[error("só fontes personalizadas têm gerador")]
    Generator,
}

/// Valida o nome de uma variável de ambiente no formato aceito pelo Railway.
pub fn validate_variable_name(name: &str) -> Result<String, InvalidSecretConfig> {
    let name = name.trim();
    let mut chars = name.chars();
    let valid = matches!(chars.next(), Some(c) if c.is_ascii_alphabetic() || c == '_')
        && chars.all(|c| c.is_ascii_alphanumeric() || c == '_')
        && name.len() <= VARIABLE_NAME_MAX;
    if valid {
        Ok(name.to_owned())
    } else {
        Err(InvalidSecretConfig::VariableName(name.to_owned()))
    }
}

/// Trecho de um template: texto literal ou placeholder `{{nome}}`. Referências do
/// Railway (`${{...}}`) são literais.
#[derive(Debug, Clone, PartialEq, Eq)]
enum Piece<'a> {
    Text(&'a str),
    Placeholder(&'a str),
}

fn pieces(template: &str) -> Result<Vec<Piece<'_>>, InvalidSecretConfig> {
    let mut out = Vec::new();
    let mut rest = template;
    let mut literal_start = 0usize;
    let mut offset = 0usize;
    while let Some(pos) = rest.find("{{") {
        let open = offset + pos;
        let after = &template[open + 2..];
        let close = after
            .find("}}")
            .ok_or(InvalidSecretConfig::UnclosedPlaceholder)?;
        let end = open + 2 + close + 2;
        let is_reference = open > 0 && template.as_bytes()[open - 1] == b'$';
        if !is_reference {
            if literal_start < open {
                out.push(Piece::Text(&template[literal_start..open]));
            }
            out.push(Piece::Placeholder(after[..close].trim()));
            literal_start = end;
        }
        offset = end;
        rest = &template[end..];
    }
    if literal_start < template.len() {
        out.push(Piece::Text(&template[literal_start..]));
    }
    Ok(out)
}

/// Placeholders de um template, validados contra o tipo da fonte.
pub fn template_fields(
    template: &str,
    kind: SourceKind,
) -> Result<Vec<SecretField>, InvalidSecretConfig> {
    let mut fields = Vec::new();
    for piece in pieces(template)? {
        if let Piece::Placeholder(name) = piece {
            let field: SecretField = name
                .parse()
                .map_err(|_| InvalidSecretConfig::UnknownPlaceholder(name.to_owned()))?;
            if !kind.fields().contains(&field) {
                return Err(InvalidSecretConfig::PlaceholderNotInKind(field, kind));
            }
            fields.push(field);
        }
    }
    if fields.is_empty() {
        return Err(InvalidSecretConfig::TemplateWithoutPlaceholder);
    }
    Ok(fields)
}

/// Dados editáveis de um vínculo.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct BindingSpec {
    pub service_instance_id: ServiceInstanceId,
    pub variable_name: String,
    pub mode: BindingMode,
    /// Campo usado em `value` e `replace`.
    pub field: Option<SecretField>,
    /// Texto com placeholders, só em `template`.
    pub template: Option<String>,
}

impl BindingSpec {
    /// Normaliza e valida contra o tipo da fonte. Campos irrelevantes ao modo são
    /// descartados.
    pub fn validate(mut self, kind: SourceKind) -> Result<Self, InvalidSecretConfig> {
        self.variable_name = validate_variable_name(&self.variable_name)?;
        match self.mode {
            BindingMode::Value | BindingMode::Replace => {
                let field = self
                    .field
                    .ok_or(InvalidSecretConfig::MissingField(self.mode))?;
                if !kind.fields().contains(&field) {
                    return Err(InvalidSecretConfig::FieldNotInKind(field, kind));
                }
                self.template = None;
            }
            BindingMode::Template => {
                let template = self
                    .template
                    .take()
                    .filter(|t| !t.trim().is_empty())
                    .ok_or(InvalidSecretConfig::MissingTemplate)?;
                if template.chars().count() > TEMPLATE_MAX {
                    return Err(InvalidSecretConfig::TemplateTooLong);
                }
                template_fields(&template, kind)?;
                self.template = Some(template);
                self.field = None;
            }
        }
        Ok(self)
    }

    /// Campos do segredo de que o vínculo depende.
    pub fn fields(&self, kind: SourceKind) -> Vec<SecretField> {
        match (self.mode, self.field, self.template.as_deref()) {
            (BindingMode::Template, _, Some(t)) => template_fields(t, kind).unwrap_or_default(),
            (_, Some(field), _) => vec![field],
            _ => vec![],
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SecretBinding {
    pub id: SecretBindingId,
    pub source_id: SecretSourceId,
    #[serde(flatten)]
    pub spec: BindingSpec,
}

#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum BuildError {
    #[error("segredo antigo não encontrado na variável")]
    OldSecretNotFound,
    #[error("valor anterior do segredo indisponível")]
    OldSecretUnknown,
    #[error("valor atual da variável indisponível")]
    CurrentValueUnknown,
    #[error("campo {0} ausente no segredo")]
    MissingField(SecretField),
}

/// Regra de montagem do valor: o modo com o campo ou o template.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ValueRule<'a> {
    pub mode: BindingMode,
    pub field: Option<SecretField>,
    pub template: Option<&'a str>,
}

impl BindingSpec {
    pub fn rule(&self) -> ValueRule<'_> {
        ValueRule {
            mode: self.mode,
            field: self.field,
            template: self.template.as_deref(),
        }
    }
}

/// Monta o novo valor da variável de um vínculo. `new` e `old` dão o valor de cada
/// campo do segredo; `current` é o valor atual (não renderizado) da variável.
pub fn build_value<'a>(
    rule: ValueRule<'_>,
    new: impl Fn(SecretField) -> Option<&'a str>,
    old: impl Fn(SecretField) -> Option<&'a str>,
    current: Option<&str>,
) -> Result<String, BuildError> {
    let get = |field| new(field).ok_or(BuildError::MissingField(field));
    match rule.mode {
        BindingMode::Value => {
            let field = rule.field.ok_or(BuildError::OldSecretUnknown)?;
            get(field).map(str::to_owned)
        }
        BindingMode::Template => {
            let template = rule.template.unwrap_or_default();
            let mut out = String::with_capacity(template.len());
            let parts = pieces(template).map_err(|_| BuildError::OldSecretUnknown)?;
            for piece in parts {
                match piece {
                    Piece::Text(text) => out.push_str(text),
                    Piece::Placeholder(name) => {
                        let field = name.parse().map_err(|_| BuildError::OldSecretUnknown)?;
                        out.push_str(get(field)?);
                    }
                }
            }
            Ok(out)
        }
        BindingMode::Replace => {
            let field = rule.field.ok_or(BuildError::OldSecretUnknown)?;
            let previous = old(field)
                .filter(|v| !v.is_empty())
                .ok_or(BuildError::OldSecretUnknown)?;
            let current = current.ok_or(BuildError::CurrentValueUnknown)?;
            if !current.contains(previous) {
                return Err(BuildError::OldSecretNotFound);
            }
            Ok(current.replace(previous, get(field)?))
        }
    }
}

/// Substitui por `[REDACTED]` qualquer ocorrência dos valores informados.
pub fn redact<'a>(message: &str, values: impl IntoIterator<Item = &'a str>) -> String {
    let mut values: Vec<&str> = values.into_iter().filter(|v| !v.is_empty()).collect();
    // Os mais longos primeiro: um segredo pode conter outro.
    values.sort_by_key(|v| std::cmp::Reverse(v.len()));
    values
        .into_iter()
        .fold(message.to_owned(), |msg, v| msg.replace(v, REDACTED))
}

/// Rotação periódica de uma fonte.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct RotationSchedule {
    pub interval_days: u16,
    pub enabled: bool,
    pub next_rotation_at: Option<DateTime<Utc>>,
}

impl RotationSchedule {
    fn interval(&self) -> Duration {
        Duration::days(i64::from(self.interval_days))
    }

    /// Aplica a configuração pedida sobre a atual. Ativar ou mudar o intervalo
    /// recomeça a contagem; retomar mantém a data pendente.
    pub fn configure(
        current: Option<Self>,
        interval_days: u16,
        enabled: bool,
        now: DateTime<Utc>,
    ) -> Result<Self, InvalidSecretConfig> {
        if !(INTERVAL_DAYS_MIN..=INTERVAL_DAYS_MAX).contains(&interval_days) {
            return Err(InvalidSecretConfig::Interval);
        }
        let mut next = Self {
            interval_days,
            enabled,
            next_rotation_at: None,
        };
        next.next_rotation_at = match current {
            Some(c) if c.interval_days == interval_days && c.next_rotation_at.is_some() => {
                c.next_rotation_at
            }
            _ => Some(now + next.interval()),
        };
        Ok(next)
    }

    pub fn is_due(&self, now: DateTime<Utc>) -> bool {
        self.enabled && self.next_rotation_at.is_some_and(|at| at <= now)
    }

    /// Disparo: a próxima data conta a partir de agora, então uma ausência longa
    /// gera uma única execução.
    pub fn fired(&mut self, now: DateTime<Utc>) {
        self.next_rotation_at = Some(now + self.interval());
    }
}

/// Origem do segredo num ambiente: serviço de banco, bucket ou variável de um serviço.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum SourceTarget {
    Database {
        railway_service_id: RailwayServiceId,
        engine: DatabaseEngine,
    },
    Bucket {
        railway_bucket_id: RailwayBucketId,
    },
    Custom {
        railway_service_id: RailwayServiceId,
        /// Nome do serviço no momento do cadastro (para histórico e itens).
        service_name: String,
        variable_name: String,
        generator: SecretGenerator,
    },
}

impl SourceTarget {
    pub fn kind(&self) -> SourceKind {
        match self {
            Self::Database { .. } => SourceKind::Database,
            Self::Bucket { .. } => SourceKind::Bucket,
            Self::Custom { .. } => SourceKind::Custom,
        }
    }

    /// Normaliza e valida o nome da variável e o gerador de uma fonte personalizada.
    pub fn validate(self) -> Result<Self, InvalidSecretConfig> {
        match self {
            Self::Custom {
                railway_service_id,
                service_name,
                variable_name,
                generator,
            } => Ok(Self::Custom {
                railway_service_id,
                service_name,
                variable_name: validate_variable_name(&variable_name)?,
                generator: generator.validate()?,
            }),
            other => Ok(other),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SecretSource {
    pub id: SecretSourceId,
    pub project_id: ProjectId,
    pub environment_id: EnvironmentId,
    pub display_name: String,
    pub target: SourceTarget,
    pub schedule: Option<RotationSchedule>,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

impl SecretSource {
    pub fn new(
        project_id: ProjectId,
        environment_id: EnvironmentId,
        display_name: &str,
        target: SourceTarget,
        now: DateTime<Utc>,
    ) -> Result<Self, InvalidSecretConfig> {
        Ok(Self {
            id: SecretSourceId::new(),
            project_id,
            environment_id,
            display_name: required_text("nome da fonte", display_name, NAME_MAX)?,
            target,
            schedule: None,
            created_at: now,
            updated_at: now,
        })
    }

    pub fn kind(&self) -> SourceKind {
        self.target.kind()
    }

    pub fn rename(&mut self, name: &str) -> Result<(), InvalidSecretConfig> {
        self.display_name = required_text("nome da fonte", name, NAME_MAX)?;
        Ok(())
    }

    /// Troca o motor de uma fonte de banco.
    pub fn set_engine(&mut self, engine: DatabaseEngine) -> Result<(), InvalidSecretConfig> {
        match &mut self.target {
            SourceTarget::Database { engine: e, .. } => {
                *e = engine;
                Ok(())
            }
            _ => Err(InvalidSecretConfig::Engine),
        }
    }

    /// Troca o gerador de uma fonte personalizada.
    pub fn set_generator(&mut self, value: SecretGenerator) -> Result<(), InvalidSecretConfig> {
        match &mut self.target {
            SourceTarget::Custom { generator, .. } => {
                *generator = value.validate()?;
                Ok(())
            }
            _ => Err(InvalidSecretConfig::Generator),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum RotationKind {
    Rotate,
    Reapply,
}

str_enum!(RotationKind { Rotate => "rotate", Reapply => "reapply" });

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum RotationTrigger {
    Manual,
    Schedule,
}

str_enum!(RotationTrigger { Manual => "manual", Schedule => "schedule" });

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum RotationStatus {
    Pending,
    Running,
    Succeeded,
    PartiallyFailed,
    Failed,
    Skipped,
    Interrupted,
}

str_enum!(RotationStatus {
    Pending => "pending",
    Running => "running",
    Succeeded => "succeeded",
    PartiallyFailed => "partially_failed",
    Failed => "failed",
    Skipped => "skipped",
    Interrupted => "interrupted",
});

impl RotationStatus {
    pub fn is_active(self) -> bool {
        matches!(self, Self::Pending | Self::Running)
    }
}

/// Resultado de uma etapa de um item (gravação da variável ou redeploy).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum StepResult {
    Pending,
    Succeeded,
    Failed,
    Skipped,
    Interrupted,
}

str_enum!(StepResult {
    Pending => "pending",
    Succeeded => "succeeded",
    Failed => "failed",
    Skipped => "skipped",
    Interrupted => "interrupted",
});

/// Rotação ou reaplicação, com nomes e IDs copiados no momento da execução.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SecretRotation {
    pub id: SecretRotationId,
    pub source_id: Option<SecretSourceId>,
    pub source_name: String,
    pub project_name: String,
    pub environment_name: String,
    pub railway_project_id: RailwayProjectId,
    pub railway_environment_id: RailwayEnvironmentId,
    pub target: SourceTarget,
    pub kind: RotationKind,
    pub trigger: RotationTrigger,
    pub requested_by: String,
    pub plan_id: Option<SecretPlanId>,
    pub status: RotationStatus,
    pub error_message: Option<String>,
    pub created_at: DateTime<Utc>,
    pub started_at: Option<DateTime<Utc>>,
    pub finished_at: Option<DateTime<Utc>>,
}

/// Um vínculo dentro de uma rotação.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SecretRotationItem {
    pub id: SecretRotationItemId,
    pub rotation_id: SecretRotationId,
    pub binding_id: Option<SecretBindingId>,
    pub service_instance_id: Option<ServiceInstanceId>,
    pub project_name: String,
    pub service_name: String,
    pub environment_name: String,
    pub railway_project_id: RailwayProjectId,
    pub railway_service_id: RailwayServiceId,
    pub railway_environment_id: RailwayEnvironmentId,
    pub variable_name: String,
    pub mode: BindingMode,
    pub field: Option<SecretField>,
    pub template: Option<String>,
    pub write_result: StepResult,
    pub redeploy_result: StepResult,
    pub error_message: Option<String>,
}

impl SecretRotationItem {
    pub fn rule(&self) -> ValueRule<'_> {
        ValueRule {
            mode: self.mode,
            field: self.field,
            template: self.template.as_deref(),
        }
    }
}

/// Resultado agregado: falha total só quando nada foi gravado.
pub fn aggregate(items: &[SecretRotationItem]) -> RotationStatus {
    let failed = |r: StepResult| matches!(r, StepResult::Failed | StepResult::Interrupted);
    let any_failure = items
        .iter()
        .any(|i| failed(i.write_result) || failed(i.redeploy_result));
    let any_written = items
        .iter()
        .any(|i| i.write_result == StepResult::Succeeded);
    match (any_failure, any_written) {
        (false, _) => RotationStatus::Succeeded,
        (true, true) => RotationStatus::PartiallyFailed,
        (true, false) => RotationStatus::Failed,
    }
}

/// O que acontecerá com a instância consumidora depois da gravação.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum RedeployDecision {
    Redeploy,
    /// Parada, dormindo ou aguardando aprovação: recebe a variável sem ser religada.
    SkipNotRunning,
    /// Estado desconhecido ou instância não encontrada no Railway.
    SkipUnknown,
}

pub fn redeploy_decision(state: ObservedState, not_found: bool) -> RedeployDecision {
    if not_found {
        return RedeployDecision::SkipUnknown;
    }
    match state {
        ObservedState::Running | ObservedState::Transitioning => RedeployDecision::Redeploy,
        ObservedState::Stopped | ObservedState::Sleeping | ObservedState::AwaitingApproval => {
            RedeployDecision::SkipNotRunning
        }
        ObservedState::Failed | ObservedState::Unknown => RedeployDecision::SkipUnknown,
    }
}

/// Vínculo no plano, com o estado lido do consumidor.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PlanBinding {
    pub binding_id: SecretBindingId,
    pub service_instance_id: ServiceInstanceId,
    pub project_name: String,
    pub service_name: String,
    pub environment_name: String,
    pub variable_name: String,
    pub mode: BindingMode,
    pub current_state: ObservedState,
    pub redeploy: RedeployDecision,
    /// Aviso específico (ex.: variável `replace` inexistente, reaplicação de `replace`).
    pub warning: Option<String>,
}

/// Serviço de origem de uma fonte personalizada: recebe o novo valor e é redeployado.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PlanSource {
    pub service_name: String,
    pub variable_name: String,
    pub current_state: ObservedState,
    pub redeploy: RedeployDecision,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SecretPlan {
    pub id: SecretPlanId,
    pub source_id: SecretSourceId,
    pub kind: RotationKind,
    /// Só em rotações de fontes personalizadas.
    #[serde(default)]
    pub source: Option<PlanSource>,
    pub bindings: Vec<PlanBinding>,
    pub warnings: Vec<String>,
    pub created_at: DateTime<Utc>,
    pub expires_at: DateTime<Utc>,
}

#[cfg(test)]
mod tests {
    use super::*;

    fn spec(mode: BindingMode, field: Option<SecretField>, template: Option<&str>) -> BindingSpec {
        BindingSpec {
            service_instance_id: ServiceInstanceId::new(),
            variable_name: "ConnectionStrings__DefaultConnection".into(),
            mode,
            field,
            template: template.map(str::to_owned),
        }
    }

    #[test]
    fn nome_de_variavel() {
        for ok in ["DATABASE_URL", "_X", "ConnectionStrings__DefaultConnection"] {
            assert!(validate_variable_name(ok).is_ok(), "{ok}");
        }
        for bad in ["", "1ABC", "A-B", "A B", "Ç"] {
            assert!(validate_variable_name(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn template_valido_preserva_referencias() {
        let t = "Host=${{Postgres.PGHOST}};Password={{password}}";
        assert_eq!(
            template_fields(t, SourceKind::Database).unwrap(),
            [SecretField::Password]
        );
        let v = spec(BindingMode::Template, None, Some(t))
            .validate(SourceKind::Database)
            .unwrap();
        let built = build_value(v.rule(), |_| Some("NOVA"), |_| None, None).unwrap();
        assert_eq!(built, "Host=${{Postgres.PGHOST}};Password=NOVA");
    }

    #[test]
    fn template_sem_placeholder() {
        let err = spec(BindingMode::Template, None, Some("Host=x;Password=fixo"))
            .validate(SourceKind::Database)
            .unwrap_err();
        assert_eq!(err, InvalidSecretConfig::TemplateWithoutPlaceholder);
        let err = spec(
            BindingMode::Template,
            None,
            Some("${{Postgres.PGPASSWORD}}"),
        )
        .validate(SourceKind::Database)
        .unwrap_err();
        assert_eq!(err, InvalidSecretConfig::TemplateWithoutPlaceholder);
    }

    #[test]
    fn placeholder_incompativel_e_desconhecido() {
        let err = spec(BindingMode::Template, None, Some("{{secret_access_key}}"))
            .validate(SourceKind::Database)
            .unwrap_err();
        assert_eq!(
            err,
            InvalidSecretConfig::PlaceholderNotInKind(
                SecretField::SecretAccessKey,
                SourceKind::Database
            )
        );
        let err = spec(BindingMode::Template, None, Some("{{senha}}"))
            .validate(SourceKind::Database)
            .unwrap_err();
        assert_eq!(err, InvalidSecretConfig::UnknownPlaceholder("senha".into()));
        let err = spec(BindingMode::Template, None, Some("{{password"))
            .validate(SourceKind::Database)
            .unwrap_err();
        assert_eq!(err, InvalidSecretConfig::UnclosedPlaceholder);
    }

    #[test]
    fn modos_value_e_replace_exigem_campo_compativel() {
        let err = spec(BindingMode::Value, None, None)
            .validate(SourceKind::Database)
            .unwrap_err();
        assert_eq!(err, InvalidSecretConfig::MissingField(BindingMode::Value));
        let err = spec(BindingMode::Replace, Some(SecretField::Password), None)
            .validate(SourceKind::Bucket)
            .unwrap_err();
        assert_eq!(
            err,
            InvalidSecretConfig::FieldNotInKind(SecretField::Password, SourceKind::Bucket)
        );
        let ok = spec(
            BindingMode::Value,
            Some(SecretField::Password),
            Some("ignorado"),
        )
        .validate(SourceKind::Database)
        .unwrap();
        assert_eq!(ok.template, None);
    }

    #[test]
    fn template_de_bucket_com_duas_chaves() {
        let v = spec(
            BindingMode::Template,
            None,
            Some("{{ access_key_id }}:{{secret_access_key}}@s3"),
        )
        .validate(SourceKind::Bucket)
        .unwrap();
        let new = |f| match f {
            SecretField::AccessKeyId => Some("AK"),
            SecretField::SecretAccessKey => Some("SK"),
            SecretField::Password | SecretField::Secret => None,
        };
        assert_eq!(
            build_value(v.rule(), new, |_| None, None).unwrap(),
            "AK:SK@s3"
        );
        assert_eq!(
            v.fields(SourceKind::Bucket),
            [SecretField::AccessKeyId, SecretField::SecretAccessKey]
        );
    }

    #[test]
    fn modo_replace() {
        let v = spec(BindingMode::Replace, Some(SecretField::Password), None);
        let built = build_value(
            v.rule(),
            |_| Some("nova"),
            |_| Some("velha"),
            Some("Host=x;Password=velha;"),
        )
        .unwrap();
        assert_eq!(built, "Host=x;Password=nova;");
        let err = build_value(
            v.rule(),
            |_| Some("nova"),
            |_| Some("velha"),
            Some("${{Postgres.DATABASE_URL}}"),
        )
        .unwrap_err();
        assert_eq!(err, BuildError::OldSecretNotFound);
        assert_eq!(err.to_string(), "segredo antigo não encontrado na variável");
        let err = build_value(v.rule(), |_| Some("nova"), |_| None, Some("x")).unwrap_err();
        assert_eq!(err, BuildError::OldSecretUnknown);
    }

    #[test]
    fn modo_value() {
        let v = spec(BindingMode::Value, Some(SecretField::Password), None);
        assert_eq!(
            build_value(v.rule(), |_| Some("nova"), |_| None, None).unwrap(),
            "nova"
        );
        assert_eq!(
            build_value(v.rule(), |_| None, |_| None, None).unwrap_err(),
            BuildError::MissingField(SecretField::Password)
        );
    }

    #[test]
    fn gerador_respeita_tamanho_e_alfabeto() {
        let mut n = 0usize;
        let mut counter = |len: usize| {
            n += 1;
            n % len
        };
        let hex = SecretGenerator {
            length: 32,
            charset: SecretCharset::Hex,
        }
        .generate(&mut counter);
        assert_eq!(hex.len(), 32);
        assert!(hex.chars().all(|c| c.is_ascii_hexdigit()), "{hex}");
        let alnum = SecretGenerator::default().generate(&mut counter);
        assert_eq!(alnum.len(), usize::from(SECRET_LENGTH_DEFAULT));
        assert!(alnum.chars().all(|c| c.is_ascii_alphanumeric()), "{alnum}");
        assert!(
            SecretGenerator {
                length: 8,
                charset: SecretCharset::Hex
            }
            .validate()
            .is_err()
        );
    }

    #[test]
    fn fonte_personalizada_valida_variavel_e_aceita_template() {
        let target = SourceTarget::Custom {
            railway_service_id: "00000000-0000-4000-8000-000000000001".parse().unwrap(),
            service_name: "Kerdos API".into(),
            variable_name: " JWT_SECRET ".into(),
            generator: SecretGenerator::default(),
        };
        let SourceTarget::Custom { variable_name, .. } = target.validate().unwrap() else {
            unreachable!()
        };
        assert_eq!(variable_name, "JWT_SECRET");
        let v = spec(BindingMode::Template, None, Some("Bearer {{secret}}"))
            .validate(SourceKind::Custom)
            .unwrap();
        assert_eq!(
            build_value(v.rule(), |_| Some("abc"), |_| None, None).unwrap(),
            "Bearer abc"
        );
        assert!(
            spec(BindingMode::Template, None, Some("{{password}}"))
                .validate(SourceKind::Custom)
                .is_err()
        );
    }

    #[test]
    fn redige_segredos() {
        let msg = "invalid value 'abc123' for x (abc123456)";
        assert_eq!(
            redact(msg, ["abc123", "abc123456", ""]),
            "invalid value '[REDACTED]' for x ([REDACTED])"
        );
    }

    #[test]
    fn motor_pela_imagem() {
        let cases = [
            (
                "ghcr.io/railwayapp-templates/postgres-ssl:16",
                Some(DatabaseEngine::Postgres),
            ),
            ("postgis/postgis:16-3.4", Some(DatabaseEngine::Postgres)),
            ("mysql:9", Some(DatabaseEngine::Mysql)),
            ("bitnami/redis:7.2", Some(DatabaseEngine::Redis)),
            ("redis@sha256:abc", Some(DatabaseEngine::Redis)),
            ("mongo:8", Some(DatabaseEngine::Mongo)),
            ("nginx:latest", None),
        ];
        for (image, expected) in cases {
            assert_eq!(DatabaseEngine::from_image(image), expected, "{image}");
        }
    }

    fn at(days: i64) -> DateTime<Utc> {
        DateTime::from_timestamp(0, 0).unwrap() + Duration::days(days)
    }

    #[test]
    fn agenda_ativar_mudar_e_retomar() {
        let s = RotationSchedule::configure(None, 30, true, at(0)).unwrap();
        assert_eq!(s.next_rotation_at, Some(at(30)));
        // Pausar e retomar mantém a data pendente.
        let paused = RotationSchedule::configure(Some(s), 30, false, at(10)).unwrap();
        assert_eq!(paused.next_rotation_at, Some(at(30)));
        assert!(!paused.is_due(at(40)));
        let resumed = RotationSchedule::configure(Some(paused), 30, true, at(40)).unwrap();
        assert!(resumed.is_due(at(40)), "data passada roda no próximo tick");
        // Mudar o intervalo recomeça a contagem.
        let changed = RotationSchedule::configure(Some(s), 7, true, at(5)).unwrap();
        assert_eq!(changed.next_rotation_at, Some(at(12)));
        assert_eq!(
            RotationSchedule::configure(None, 0, true, at(0)).unwrap_err(),
            InvalidSecretConfig::Interval
        );
        assert!(RotationSchedule::configure(None, 366, true, at(0)).is_err());
    }

    #[test]
    fn agenda_ausencia_longa_roda_uma_vez() {
        let mut s = RotationSchedule::configure(None, 30, true, at(0)).unwrap();
        let back = at(100);
        assert!(s.is_due(back));
        s.fired(back);
        assert_eq!(s.next_rotation_at, Some(at(130)));
        assert!(!s.is_due(back));
    }

    #[test]
    fn decisao_de_redeploy() {
        use ObservedState::*;
        assert_eq!(
            redeploy_decision(Running, false),
            RedeployDecision::Redeploy
        );
        assert_eq!(
            redeploy_decision(Stopped, false),
            RedeployDecision::SkipNotRunning
        );
        assert_eq!(
            redeploy_decision(Sleeping, false),
            RedeployDecision::SkipNotRunning
        );
        assert_eq!(
            redeploy_decision(Running, true),
            RedeployDecision::SkipUnknown
        );
    }

    fn item(write: StepResult, redeploy: StepResult) -> SecretRotationItem {
        SecretRotationItem {
            id: SecretRotationItemId::new(),
            rotation_id: SecretRotationId::new(),
            binding_id: None,
            service_instance_id: None,
            project_name: "p".into(),
            service_name: "s".into(),
            environment_name: "e".into(),
            railway_project_id: "00000000-0000-4000-8000-000000000001".parse().unwrap(),
            railway_service_id: "00000000-0000-4000-8000-000000000002".parse().unwrap(),
            railway_environment_id: "00000000-0000-4000-8000-000000000003".parse().unwrap(),
            variable_name: "X".into(),
            mode: BindingMode::Value,
            field: Some(SecretField::Password),
            template: None,
            write_result: write,
            redeploy_result: redeploy,
            error_message: None,
        }
    }

    #[test]
    fn agregacao() {
        use StepResult::*;
        assert_eq!(
            aggregate(&[item(Succeeded, Succeeded), item(Succeeded, Skipped)]),
            RotationStatus::Succeeded
        );
        assert_eq!(
            aggregate(&[item(Succeeded, Succeeded), item(Failed, Skipped)]),
            RotationStatus::PartiallyFailed
        );
        assert_eq!(
            aggregate(&[item(Succeeded, Failed)]),
            RotationStatus::PartiallyFailed
        );
        assert_eq!(aggregate(&[item(Failed, Skipped)]), RotationStatus::Failed);
        assert_eq!(
            aggregate(&[item(Skipped, Skipped)]),
            RotationStatus::Succeeded
        );
    }
}
