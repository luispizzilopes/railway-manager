//! Rotação de segredos: fontes, vínculos, plano, execução e histórico. Nenhuma
//! resposta contém valores de segredo ou de variáveis.

use application::secrets::{NewSource, ScheduleInput, SourceChanges};
use axum::Extension;
use axum::Json;
use axum::extract::{Path, Query, State};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use domain::ids::{ProjectId, SecretBindingId, SecretPlanId, SecretRotationId, SecretSourceId};
use domain::secrets::{
    BindingMode, BindingSpec, DatabaseEngine, RotationKind, SecretCharset, SecretField,
    SecretGenerator, SourceTarget,
};
use serde::{Deserialize, Deserializer};
use serde_json::json;

use super::util::{Body, id, parse};
use crate::AppState;
use crate::auth::Principal;
use crate::error::{ApiError, ApiResult};

pub async fn list_secret_sources(State(state): State<AppState>) -> ApiResult<Response> {
    Ok(Json(state.secrets.list().await?).into_response())
}

pub async fn secret_candidates(
    State(state): State<AppState>,
    Path(project): Path<String>,
) -> ApiResult<Response> {
    let project: ProjectId = id(&project)?;
    Ok(Json(state.secrets.candidates(project).await?).into_response())
}

#[derive(Deserialize)]
pub struct SourceInput {
    project_id: String,
    railway_environment_id: String,
    display_name: Option<String>,
    kind: String,
    railway_service_id: Option<String>,
    engine: Option<String>,
    railway_bucket_id: Option<String>,
    /// Fonte personalizada: variável do serviço e gerador do novo valor.
    variable_name: Option<String>,
    secret_length: Option<u16>,
    secret_charset: Option<String>,
}

/// Gerador pedido; campos ausentes usam o padrão (ou o valor atual no PATCH).
fn generator(
    base: SecretGenerator,
    length: Option<u16>,
    charset: Option<&str>,
) -> ApiResult<SecretGenerator> {
    Ok(SecretGenerator {
        length: length.unwrap_or(base.length),
        charset: charset
            .map(|c| parse::<SecretCharset>("secret_charset", c))
            .transpose()?
            .unwrap_or(base.charset),
    })
}

fn required<'a>(field: &str, value: &'a Option<String>) -> ApiResult<&'a str> {
    value
        .as_deref()
        .filter(|v| !v.trim().is_empty())
        .ok_or_else(|| ApiError::bad_request(format!("{field} é obrigatório")))
}

pub async fn create_secret_source(
    State(state): State<AppState>,
    body: Body<SourceInput>,
) -> ApiResult<Response> {
    let Json(input) = body?;
    let target = match input.kind.as_str() {
        "database" => SourceTarget::Database {
            railway_service_id: parse(
                "railway_service_id",
                required("railway_service_id", &input.railway_service_id)?,
            )?,
            engine: parse::<DatabaseEngine>("engine", required("engine", &input.engine)?)?,
        },
        "bucket" => SourceTarget::Bucket {
            railway_bucket_id: parse(
                "railway_bucket_id",
                required("railway_bucket_id", &input.railway_bucket_id)?,
            )?,
        },
        "custom" => SourceTarget::Custom {
            railway_service_id: parse(
                "railway_service_id",
                required("railway_service_id", &input.railway_service_id)?,
            )?,
            // Preenchido pelo caso de uso a partir do Railway.
            service_name: String::new(),
            variable_name: required("variable_name", &input.variable_name)?.to_owned(),
            generator: generator(
                SecretGenerator::default(),
                input.secret_length,
                input.secret_charset.as_deref(),
            )?,
        },
        other => return Err(ApiError::bad_request(format!("kind inválido: '{other}'"))),
    };
    let source = state
        .secrets
        .create_source(NewSource {
            project_id: parse("project_id", &input.project_id)?,
            railway_environment_id: parse("railway_environment_id", &input.railway_environment_id)?,
            display_name: input.display_name,
            target,
        })
        .await?;
    Ok((StatusCode::CREATED, Json(source)).into_response())
}

pub async fn get_secret_source(
    State(state): State<AppState>,
    Path(source): Path<String>,
) -> ApiResult<Response> {
    let source: SecretSourceId = id(&source)?;
    Ok(Json(state.secrets.get(source).await?).into_response())
}

#[derive(Deserialize)]
pub struct ScheduleBody {
    interval_days: u16,
    enabled: bool,
}

/// Distingue campo ausente (`None`) de `null` explícito (`Some(None)`).
fn double_option<'de, D, T>(deserializer: D) -> Result<Option<Option<T>>, D::Error>
where
    D: Deserializer<'de>,
    T: Deserialize<'de>,
{
    Option::<T>::deserialize(deserializer).map(Some)
}

#[derive(Deserialize)]
pub struct SourcePatch {
    display_name: Option<String>,
    engine: Option<String>,
    secret_length: Option<u16>,
    secret_charset: Option<String>,
    #[serde(default, deserialize_with = "double_option")]
    schedule: Option<Option<ScheduleBody>>,
}

pub async fn update_secret_source(
    State(state): State<AppState>,
    Path(source): Path<String>,
    body: Body<SourcePatch>,
) -> ApiResult<Response> {
    let source: SecretSourceId = id(&source)?;
    let Json(input) = body?;
    let generator = if input.secret_length.is_some() || input.secret_charset.is_some() {
        let current = match state.secrets.get(source).await?.summary.source.target {
            SourceTarget::Custom { generator, .. } => generator,
            _ => SecretGenerator::default(),
        };
        Some(generator(
            current,
            input.secret_length,
            input.secret_charset.as_deref(),
        )?)
    } else {
        None
    };
    let changes = SourceChanges {
        display_name: input.display_name,
        generator,
        engine: input
            .engine
            .as_deref()
            .map(|e| parse("engine", e))
            .transpose()?,
        schedule: input.schedule.map(|s| {
            s.map(|s| ScheduleInput {
                interval_days: s.interval_days,
                enabled: s.enabled,
            })
        }),
    };
    Ok(Json(state.secrets.update_source(source, changes).await?).into_response())
}

pub async fn delete_secret_source(
    State(state): State<AppState>,
    Path(source): Path<String>,
) -> ApiResult<Response> {
    state.secrets.delete_source(id(&source)?).await?;
    Ok(StatusCode::NO_CONTENT.into_response())
}

#[derive(Deserialize)]
pub struct BindingInput {
    service_instance_id: String,
    variable_name: String,
    mode: String,
    field: Option<String>,
    template: Option<String>,
}

fn binding_spec(input: BindingInput) -> ApiResult<BindingSpec> {
    Ok(BindingSpec {
        service_instance_id: parse("service_instance_id", &input.service_instance_id)?,
        variable_name: input.variable_name,
        mode: parse::<BindingMode>("mode", &input.mode)?,
        field: input
            .field
            .as_deref()
            .filter(|f| !f.is_empty())
            .map(|f| parse::<SecretField>("field", f))
            .transpose()?,
        template: input.template,
    })
}

pub async fn create_secret_binding(
    State(state): State<AppState>,
    Path(source): Path<String>,
    body: Body<BindingInput>,
) -> ApiResult<Response> {
    let source: SecretSourceId = id(&source)?;
    let Json(input) = body?;
    let binding = state
        .secrets
        .add_binding(source, binding_spec(input)?)
        .await?;
    Ok((StatusCode::CREATED, Json(binding)).into_response())
}

pub async fn update_secret_binding(
    State(state): State<AppState>,
    Path(binding): Path<String>,
    body: Body<BindingInput>,
) -> ApiResult<Response> {
    let binding: SecretBindingId = id(&binding)?;
    let Json(input) = body?;
    let binding = state
        .secrets
        .update_binding(binding, binding_spec(input)?)
        .await?;
    Ok(Json(binding).into_response())
}

pub async fn delete_secret_binding(
    State(state): State<AppState>,
    Path(binding): Path<String>,
) -> ApiResult<Response> {
    state.secrets.remove_binding(id(&binding)?).await?;
    Ok(StatusCode::NO_CONTENT.into_response())
}

#[derive(Deserialize)]
pub struct RotationPlanInput {
    kind: Option<String>,
}

pub async fn plan_secret_rotation(
    State(state): State<AppState>,
    Path(source): Path<String>,
    body: Body<RotationPlanInput>,
) -> ApiResult<Response> {
    let source: SecretSourceId = id(&source)?;
    let Json(input) = body?;
    let kind = match input.kind.as_deref() {
        None => RotationKind::Rotate,
        Some(raw) => parse("kind", raw)?,
    };
    Ok(Json(state.secrets.plan(source, kind).await?).into_response())
}

#[derive(Deserialize)]
pub struct RotationExecuteInput {
    plan_id: Option<String>,
}

pub async fn execute_secret_rotation(
    State(state): State<AppState>,
    Extension(principal): Extension<Principal>,
    body: Body<RotationExecuteInput>,
) -> ApiResult<Response> {
    let Json(input) = body?;
    let plan_id: SecretPlanId = match input.plan_id.as_deref() {
        Some(raw) => parse("plan_id", raw)?,
        None => {
            return Err(ApiError::bad_request(
                "plan_id é obrigatório: gere e confirme um plano",
            ));
        }
    };
    let rotation_id = state.secrets.execute(plan_id, &principal.username).await?;
    Ok((
        StatusCode::ACCEPTED,
        Json(json!({ "rotation_id": rotation_id })),
    )
        .into_response())
}

pub async fn get_secret_rotation(
    State(state): State<AppState>,
    Path(rotation): Path<String>,
) -> ApiResult<Response> {
    let rotation: SecretRotationId = id(&rotation)?;
    let (rotation, items) = state.secrets.get_rotation(rotation).await?;
    let done = !rotation.status.is_active();
    Ok(Json(json!({ "rotation": rotation, "items": items, "done": done })).into_response())
}

#[derive(Deserialize)]
pub struct RotationPageQuery {
    page: Option<u32>,
    per_page: Option<u32>,
}

pub async fn secret_rotation_history(
    State(state): State<AppState>,
    Path(source): Path<String>,
    Query(q): Query<RotationPageQuery>,
) -> ApiResult<Response> {
    let source: SecretSourceId = id(&source)?;
    let page = state
        .secrets
        .history(source, q.page.unwrap_or(1), q.per_page.unwrap_or(20))
        .await?;
    Ok(Json(page).into_response())
}
