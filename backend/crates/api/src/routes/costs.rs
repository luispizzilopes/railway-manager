//! Custos do ciclo de cobrança atual, lidos do Railway.

use axum::Json;
use axum::extract::State;
use axum::response::{IntoResponse, Response};

use crate::AppState;
use crate::error::ApiResult;

pub async fn costs(State(state): State<AppState>) -> ApiResult<Response> {
    Ok(Json(state.costs.report(false).await?).into_response())
}

pub async fn refresh_costs(State(state): State<AppState>) -> ApiResult<Response> {
    Ok(Json(state.costs.report(true).await?).into_response())
}
