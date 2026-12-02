//! Fontes de segredo, vínculos, planos e rotações (change add-secret-rotation).
//! Nenhuma coluna guarda valor de segredo.

use application::ports::{
    Page, RepoError, RepoResult, SecretPlanOutcome, SecretRotationRepository,
    SecretSourceRepository,
};
use async_trait::async_trait;
use chrono::{DateTime, Utc};
use domain::ids::{SecretBindingId, SecretPlanId, SecretRotationId, SecretSourceId};
use domain::secrets::{
    BindingSpec, RotationSchedule, SecretBinding, SecretGenerator, SecretPlan, SecretRotation,
    SecretRotationItem, SecretSource, SourceKind, SourceTarget,
};
use sqlx::sqlite::SqliteRow;
use sqlx::{SqliteConnection, SqlitePool};

use super::{RowExt, db_err, opt_ts, ts};

const INTERRUPTED: &str = "interrompida por reinício do servidor";

#[derive(Clone)]
pub struct SqliteSecretSources {
    pool: SqlitePool,
}

impl SqliteSecretSources {
    pub fn new(pool: SqlitePool) -> Self {
        Self { pool }
    }
}

#[derive(Clone)]
pub struct SqliteSecretRotations {
    pool: SqlitePool,
}

impl SqliteSecretRotations {
    pub fn new(pool: SqlitePool) -> Self {
        Self { pool }
    }
}

fn corrupt(detail: impl std::fmt::Display) -> RepoError {
    RepoError::Database(format!(
        "dado de rotação de segredo inválido no banco: {detail}"
    ))
}

/// Colunas do alvo da fonte (e da cópia na rotação).
struct TargetColumns {
    kind: &'static str,
    engine: Option<&'static str>,
    service: Option<String>,
    bucket: Option<String>,
    service_name: Option<String>,
    variable_name: Option<String>,
    length: Option<i64>,
    charset: Option<&'static str>,
}

fn target_columns(target: &SourceTarget) -> TargetColumns {
    let mut c = TargetColumns {
        kind: target.kind().as_str(),
        engine: None,
        service: None,
        bucket: None,
        service_name: None,
        variable_name: None,
        length: None,
        charset: None,
    };
    match target {
        SourceTarget::Database {
            railway_service_id,
            engine,
        } => {
            c.engine = Some(engine.as_str());
            c.service = Some(railway_service_id.to_string());
        }
        SourceTarget::Bucket { railway_bucket_id } => {
            c.bucket = Some(railway_bucket_id.to_string());
        }
        SourceTarget::Custom {
            railway_service_id,
            service_name,
            variable_name,
            generator,
        } => {
            c.service = Some(railway_service_id.to_string());
            c.service_name = Some(service_name.clone());
            c.variable_name = Some(variable_name.clone());
            c.length = Some(i64::from(generator.length));
            c.charset = Some(generator.charset.as_str());
        }
    }
    c
}

fn target_from(row: &SqliteRow, kind_column: &str) -> RepoResult<SourceTarget> {
    let kind: SourceKind = row.parse(kind_column)?;
    Ok(match kind {
        SourceKind::Database => SourceTarget::Database {
            railway_service_id: row.parse("railway_service_id")?,
            engine: row.parse("engine")?,
        },
        SourceKind::Bucket => SourceTarget::Bucket {
            railway_bucket_id: row.parse("railway_bucket_id")?,
        },
        SourceKind::Custom => SourceTarget::Custom {
            railway_service_id: row.parse("railway_service_id")?,
            service_name: row.text("service_name")?,
            variable_name: row.text("variable_name")?,
            generator: SecretGenerator {
                length: u16::try_from(row.int("secret_length")?).map_err(corrupt)?,
                charset: row.parse("secret_charset")?,
            },
        },
    })
}

fn source_from(row: &SqliteRow) -> RepoResult<SecretSource> {
    let schedule = match row.opt_int("schedule_interval_days")? {
        Some(days) => Some(RotationSchedule {
            interval_days: u16::try_from(days).map_err(corrupt)?,
            enabled: row.flag("schedule_enabled")?,
            next_rotation_at: row.opt_time("next_rotation_at")?,
        }),
        None => None,
    };
    Ok(SecretSource {
        id: row.parse("id")?,
        project_id: row.parse("project_id")?,
        environment_id: row.parse("environment_id")?,
        display_name: row.text("display_name")?,
        target: target_from(row, "kind")?,
        schedule,
        created_at: row.time("created_at")?,
        updated_at: row.time("updated_at")?,
    })
}

fn binding_from(row: &SqliteRow) -> RepoResult<SecretBinding> {
    Ok(SecretBinding {
        id: row.parse("id")?,
        source_id: row.parse("source_id")?,
        spec: BindingSpec {
            service_instance_id: row.parse("service_instance_id")?,
            variable_name: row.text("variable_name")?,
            mode: row.parse("mode")?,
            field: row.opt_parse("field")?,
            template: row.opt_text("template")?,
        },
    })
}

fn rotation_from(row: &SqliteRow) -> RepoResult<SecretRotation> {
    Ok(SecretRotation {
        id: row.parse("id")?,
        source_id: row.opt_parse("source_id")?,
        source_name: row.text("source_name")?,
        project_name: row.text("project_name")?,
        environment_name: row.text("environment_name")?,
        railway_project_id: row.parse("railway_project_id")?,
        railway_environment_id: row.parse("railway_environment_id")?,
        target: target_from(row, "source_kind")?,
        kind: row.parse("kind")?,
        trigger: row.parse("trigger")?,
        requested_by: row.text("requested_by")?,
        plan_id: row.opt_parse("plan_id")?,
        status: row.parse("status")?,
        error_message: row.opt_text("error_message")?,
        created_at: row.time("created_at")?,
        started_at: row.opt_time("started_at")?,
        finished_at: row.opt_time("finished_at")?,
    })
}

fn item_from(row: &SqliteRow) -> RepoResult<SecretRotationItem> {
    Ok(SecretRotationItem {
        id: row.parse("id")?,
        rotation_id: row.parse("rotation_id")?,
        binding_id: row.opt_parse("binding_id")?,
        service_instance_id: row.opt_parse("service_instance_id")?,
        project_name: row.text("project_name")?,
        service_name: row.text("service_name")?,
        environment_name: row.text("environment_name")?,
        railway_project_id: row.parse("railway_project_id")?,
        railway_service_id: row.parse("railway_service_id")?,
        railway_environment_id: row.parse("railway_environment_id")?,
        variable_name: row.text("variable_name")?,
        mode: row.parse("mode")?,
        field: row.opt_parse("field")?,
        template: row.opt_text("template")?,
        write_result: row.parse("write_result")?,
        redeploy_result: row.parse("redeploy_result")?,
        error_message: row.opt_text("error_message")?,
    })
}

async fn insert_rotation(conn: &mut SqliteConnection, r: &SecretRotation) -> RepoResult<()> {
    let c = target_columns(&r.target);
    sqlx::query(
        "INSERT INTO secret_rotations (id, source_id, source_name, project_name, environment_name,
                                       railway_project_id, railway_environment_id, source_kind,
                                       engine, railway_service_id, railway_bucket_id,
                                       service_name, variable_name, secret_length, secret_charset,
                                       kind, trigger, requested_by, plan_id, status, error_message,
                                       created_at, started_at, finished_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    )
    .bind(r.id.to_string())
    .bind(r.source_id.map(|s| s.to_string()))
    .bind(&r.source_name)
    .bind(&r.project_name)
    .bind(&r.environment_name)
    .bind(r.railway_project_id.as_str())
    .bind(r.railway_environment_id.as_str())
    .bind(c.kind)
    .bind(c.engine)
    .bind(c.service)
    .bind(c.bucket)
    .bind(c.service_name)
    .bind(c.variable_name)
    .bind(c.length)
    .bind(c.charset)
    .bind(r.kind.as_str())
    .bind(r.trigger.as_str())
    .bind(&r.requested_by)
    .bind(r.plan_id.map(|p| p.to_string()))
    .bind(r.status.as_str())
    .bind(&r.error_message)
    .bind(ts(r.created_at))
    .bind(opt_ts(r.started_at))
    .bind(opt_ts(r.finished_at))
    .execute(&mut *conn)
    .await
    .map_err(db_err)?;
    Ok(())
}

async fn insert_items(conn: &mut SqliteConnection, items: &[SecretRotationItem]) -> RepoResult<()> {
    for (position, i) in items.iter().enumerate() {
        sqlx::query(
            "INSERT INTO secret_rotation_items (id, rotation_id, binding_id, service_instance_id,
                                                project_name, service_name, environment_name,
                                                railway_project_id, railway_service_id,
                                                railway_environment_id, variable_name, mode,
                                                field, template, write_result, redeploy_result,
                                                error_message, position)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        )
        .bind(i.id.to_string())
        .bind(i.rotation_id.to_string())
        .bind(i.binding_id.map(|b| b.to_string()))
        .bind(i.service_instance_id.map(|s| s.to_string()))
        .bind(&i.project_name)
        .bind(&i.service_name)
        .bind(&i.environment_name)
        .bind(i.railway_project_id.as_str())
        .bind(i.railway_service_id.as_str())
        .bind(i.railway_environment_id.as_str())
        .bind(&i.variable_name)
        .bind(i.mode.as_str())
        .bind(i.field.map(|f| f.as_str()))
        .bind(&i.template)
        .bind(i.write_result.as_str())
        .bind(i.redeploy_result.as_str())
        .bind(&i.error_message)
        .bind(position as i64)
        .execute(&mut *conn)
        .await
        .map_err(db_err)?;
    }
    Ok(())
}

#[async_trait]
impl SecretSourceRepository for SqliteSecretSources {
    async fn insert(&self, s: &SecretSource) -> RepoResult<()> {
        let c = target_columns(&s.target);
        sqlx::query(
            "INSERT INTO secret_sources (id, project_id, environment_id, kind, engine,
                                         railway_service_id, railway_bucket_id, service_name,
                                         variable_name, secret_length, secret_charset,
                                         display_name, schedule_interval_days, schedule_enabled,
                                         next_rotation_at, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        )
        .bind(s.id.to_string())
        .bind(s.project_id.to_string())
        .bind(s.environment_id.to_string())
        .bind(c.kind)
        .bind(c.engine)
        .bind(c.service)
        .bind(c.bucket)
        .bind(c.service_name)
        .bind(c.variable_name)
        .bind(c.length)
        .bind(c.charset)
        .bind(&s.display_name)
        .bind(s.schedule.map(|c| i64::from(c.interval_days)))
        .bind(s.schedule.is_some_and(|c| c.enabled))
        .bind(opt_ts(s.schedule.and_then(|c| c.next_rotation_at)))
        .bind(ts(s.created_at))
        .bind(ts(s.updated_at))
        .execute(&self.pool)
        .await
        .map_err(db_err)?;
        Ok(())
    }

    async fn get(&self, id: SecretSourceId) -> RepoResult<Option<SecretSource>> {
        sqlx::query("SELECT * FROM secret_sources WHERE id = ?")
            .bind(id.to_string())
            .fetch_optional(&self.pool)
            .await
            .map_err(db_err)?
            .as_ref()
            .map(source_from)
            .transpose()
    }

    async fn list(&self) -> RepoResult<Vec<SecretSource>> {
        sqlx::query("SELECT * FROM secret_sources ORDER BY display_name COLLATE NOCASE, id")
            .fetch_all(&self.pool)
            .await
            .map_err(db_err)?
            .iter()
            .map(source_from)
            .collect()
    }

    async fn update(&self, s: &SecretSource) -> RepoResult<()> {
        let c = target_columns(&s.target);
        let affected = sqlx::query(
            "UPDATE secret_sources
                SET display_name = ?, engine = ?, secret_length = ?, secret_charset = ?,
                    schedule_interval_days = ?, schedule_enabled = ?, next_rotation_at = ?,
                    updated_at = ?
              WHERE id = ?",
        )
        .bind(&s.display_name)
        .bind(c.engine)
        .bind(c.length)
        .bind(c.charset)
        .bind(s.schedule.map(|c| i64::from(c.interval_days)))
        .bind(s.schedule.is_some_and(|c| c.enabled))
        .bind(opt_ts(s.schedule.and_then(|c| c.next_rotation_at)))
        .bind(ts(s.updated_at))
        .bind(s.id.to_string())
        .execute(&self.pool)
        .await
        .map_err(db_err)?
        .rows_affected();
        if affected == 0 {
            return Err(RepoError::NotFound);
        }
        Ok(())
    }

    async fn delete(&self, id: SecretSourceId) -> RepoResult<()> {
        let affected = sqlx::query("DELETE FROM secret_sources WHERE id = ?")
            .bind(id.to_string())
            .execute(&self.pool)
            .await
            .map_err(db_err)?
            .rows_affected();
        if affected == 0 {
            return Err(RepoError::NotFound);
        }
        Ok(())
    }

    async fn due(&self, now: DateTime<Utc>) -> RepoResult<Vec<SecretSource>> {
        sqlx::query(
            "SELECT * FROM secret_sources
              WHERE schedule_enabled = 1 AND next_rotation_at IS NOT NULL
                AND next_rotation_at <= ?
              ORDER BY next_rotation_at, id",
        )
        .bind(ts(now))
        .fetch_all(&self.pool)
        .await
        .map_err(db_err)?
        .iter()
        .map(source_from)
        .collect()
    }

    async fn insert_binding(&self, b: &SecretBinding) -> RepoResult<()> {
        sqlx::query(
            "INSERT INTO secret_bindings (id, source_id, service_instance_id, variable_name, mode,
                                          field, template)
             VALUES (?, ?, ?, ?, ?, ?, ?)",
        )
        .bind(b.id.to_string())
        .bind(b.source_id.to_string())
        .bind(b.spec.service_instance_id.to_string())
        .bind(&b.spec.variable_name)
        .bind(b.spec.mode.as_str())
        .bind(b.spec.field.map(|f| f.as_str()))
        .bind(&b.spec.template)
        .execute(&self.pool)
        .await
        .map_err(db_err)?;
        Ok(())
    }

    async fn update_binding(&self, b: &SecretBinding) -> RepoResult<()> {
        let affected = sqlx::query(
            "UPDATE secret_bindings
                SET service_instance_id = ?, variable_name = ?, mode = ?, field = ?, template = ?
              WHERE id = ?",
        )
        .bind(b.spec.service_instance_id.to_string())
        .bind(&b.spec.variable_name)
        .bind(b.spec.mode.as_str())
        .bind(b.spec.field.map(|f| f.as_str()))
        .bind(&b.spec.template)
        .bind(b.id.to_string())
        .execute(&self.pool)
        .await
        .map_err(db_err)?
        .rows_affected();
        if affected == 0 {
            return Err(RepoError::NotFound);
        }
        Ok(())
    }

    async fn get_binding(&self, id: SecretBindingId) -> RepoResult<Option<SecretBinding>> {
        sqlx::query("SELECT * FROM secret_bindings WHERE id = ?")
            .bind(id.to_string())
            .fetch_optional(&self.pool)
            .await
            .map_err(db_err)?
            .as_ref()
            .map(binding_from)
            .transpose()
    }

    async fn delete_binding(&self, id: SecretBindingId) -> RepoResult<()> {
        let affected = sqlx::query("DELETE FROM secret_bindings WHERE id = ?")
            .bind(id.to_string())
            .execute(&self.pool)
            .await
            .map_err(db_err)?
            .rows_affected();
        if affected == 0 {
            return Err(RepoError::NotFound);
        }
        Ok(())
    }

    async fn list_bindings(&self, source: SecretSourceId) -> RepoResult<Vec<SecretBinding>> {
        sqlx::query("SELECT * FROM secret_bindings WHERE source_id = ? ORDER BY rowid")
            .bind(source.to_string())
            .fetch_all(&self.pool)
            .await
            .map_err(db_err)?
            .iter()
            .map(binding_from)
            .collect()
    }
}

#[async_trait]
impl SecretRotationRepository for SqliteSecretRotations {
    async fn save_plan(&self, plan: &SecretPlan) -> RepoResult<()> {
        let payload = serde_json::to_string(plan).map_err(corrupt)?;
        sqlx::query(
            "INSERT INTO secret_rotation_plans (id, payload_json, created_at, expires_at)
             VALUES (?, ?, ?, ?)",
        )
        .bind(plan.id.to_string())
        .bind(payload)
        .bind(ts(plan.created_at))
        .bind(ts(plan.expires_at))
        .execute(&self.pool)
        .await
        .map_err(db_err)?;
        Ok(())
    }

    async fn get_plan(&self, id: SecretPlanId) -> RepoResult<Option<SecretPlan>> {
        let payload: Option<String> =
            sqlx::query_scalar("SELECT payload_json FROM secret_rotation_plans WHERE id = ?")
                .bind(id.to_string())
                .fetch_optional(&self.pool)
                .await
                .map_err(db_err)?;
        payload
            .map(|p| serde_json::from_str(&p).map_err(corrupt))
            .transpose()
    }

    async fn consume_plan(
        &self,
        plan: SecretPlanId,
        now: DateTime<Utc>,
        rotation: &SecretRotation,
        items: &[SecretRotationItem],
    ) -> RepoResult<SecretPlanOutcome> {
        // BEGIN IMMEDIATE serializa consumidores concorrentes do mesmo plano.
        let mut tx = self
            .pool
            .begin_with("BEGIN IMMEDIATE")
            .await
            .map_err(db_err)?;
        let row =
            sqlx::query("SELECT expires_at, consumed_at FROM secret_rotation_plans WHERE id = ?")
                .bind(plan.to_string())
                .fetch_optional(&mut *tx)
                .await
                .map_err(db_err)?;
        let Some(row) = row else {
            return Ok(SecretPlanOutcome::NotFound);
        };
        if row.opt_text("consumed_at")?.is_some() {
            let rotation: Option<String> =
                sqlx::query_scalar("SELECT id FROM secret_rotations WHERE plan_id = ?")
                    .bind(plan.to_string())
                    .fetch_optional(&mut *tx)
                    .await
                    .map_err(db_err)?;
            let rotation = rotation.map(|r| r.parse().map_err(corrupt)).transpose()?;
            return Ok(SecretPlanOutcome::AlreadyConsumed(rotation));
        }
        if row.time("expires_at")? <= now {
            return Ok(SecretPlanOutcome::Expired);
        }
        sqlx::query("UPDATE secret_rotation_plans SET consumed_at = ? WHERE id = ?")
            .bind(ts(now))
            .bind(plan.to_string())
            .execute(&mut *tx)
            .await
            .map_err(db_err)?;
        match insert_rotation(&mut tx, rotation).await {
            Ok(()) => {}
            // Sem commit: o plano continua não consumido e nada é criado.
            Err(RepoError::Conflict(_)) => return Ok(SecretPlanOutcome::Conflict),
            Err(err) => return Err(err),
        }
        insert_items(&mut tx, items).await?;
        tx.commit().await.map_err(db_err)?;
        Ok(SecretPlanOutcome::Created)
    }

    async fn insert(
        &self,
        rotation: &SecretRotation,
        items: &[SecretRotationItem],
    ) -> RepoResult<()> {
        let mut tx = self.pool.begin().await.map_err(db_err)?;
        insert_rotation(&mut tx, rotation).await?;
        insert_items(&mut tx, items).await?;
        tx.commit().await.map_err(db_err)
    }

    async fn get(
        &self,
        id: SecretRotationId,
    ) -> RepoResult<Option<(SecretRotation, Vec<SecretRotationItem>)>> {
        let Some(row) = sqlx::query("SELECT * FROM secret_rotations WHERE id = ?")
            .bind(id.to_string())
            .fetch_optional(&self.pool)
            .await
            .map_err(db_err)?
        else {
            return Ok(None);
        };
        let items = sqlx::query(
            "SELECT * FROM secret_rotation_items WHERE rotation_id = ? ORDER BY position",
        )
        .bind(id.to_string())
        .fetch_all(&self.pool)
        .await
        .map_err(db_err)?
        .iter()
        .map(item_from)
        .collect::<RepoResult<_>>()?;
        Ok(Some((rotation_from(&row)?, items)))
    }

    async fn update(&self, r: &SecretRotation) -> RepoResult<()> {
        sqlx::query(
            "UPDATE secret_rotations
                SET status = ?, error_message = ?, started_at = ?, finished_at = ?
              WHERE id = ?",
        )
        .bind(r.status.as_str())
        .bind(&r.error_message)
        .bind(opt_ts(r.started_at))
        .bind(opt_ts(r.finished_at))
        .bind(r.id.to_string())
        .execute(&self.pool)
        .await
        .map_err(db_err)?;
        Ok(())
    }

    async fn update_item(&self, i: &SecretRotationItem) -> RepoResult<()> {
        sqlx::query(
            "UPDATE secret_rotation_items
                SET write_result = ?, redeploy_result = ?, error_message = ?
              WHERE id = ?",
        )
        .bind(i.write_result.as_str())
        .bind(i.redeploy_result.as_str())
        .bind(&i.error_message)
        .bind(i.id.to_string())
        .execute(&self.pool)
        .await
        .map_err(db_err)?;
        Ok(())
    }

    async fn list(
        &self,
        source: SecretSourceId,
        page: u32,
        per_page: u32,
    ) -> RepoResult<Page<SecretRotation>> {
        let total: i64 =
            sqlx::query_scalar("SELECT COUNT(*) FROM secret_rotations WHERE source_id = ?")
                .bind(source.to_string())
                .fetch_one(&self.pool)
                .await
                .map_err(db_err)?;
        let items = sqlx::query(
            "SELECT * FROM secret_rotations WHERE source_id = ?
              ORDER BY created_at DESC, rowid DESC LIMIT ? OFFSET ?",
        )
        .bind(source.to_string())
        .bind(i64::from(per_page))
        .bind(i64::from(page.saturating_sub(1)) * i64::from(per_page))
        .fetch_all(&self.pool)
        .await
        .map_err(db_err)?
        .iter()
        .map(rotation_from)
        .collect::<RepoResult<_>>()?;
        Ok(Page {
            items,
            total: total as u64,
            page,
            per_page,
        })
    }

    async fn latest_by_source(&self) -> RepoResult<Vec<SecretRotation>> {
        sqlx::query(
            "SELECT r.* FROM secret_rotations r
              WHERE r.source_id IS NOT NULL
                AND r.rowid = (SELECT x.rowid FROM secret_rotations x
                                WHERE x.source_id = r.source_id
                                ORDER BY x.created_at DESC, x.rowid DESC LIMIT 1)",
        )
        .fetch_all(&self.pool)
        .await
        .map_err(db_err)?
        .iter()
        .map(rotation_from)
        .collect()
    }

    async fn has_active(&self, source: SecretSourceId) -> RepoResult<bool> {
        let count: i64 = sqlx::query_scalar(
            "SELECT COUNT(*) FROM secret_rotations
              WHERE source_id = ? AND status IN ('pending', 'running')",
        )
        .bind(source.to_string())
        .fetch_one(&self.pool)
        .await
        .map_err(db_err)?;
        Ok(count > 0)
    }

    async fn interrupt_unfinished(&self, now: DateTime<Utc>) -> RepoResult<u64> {
        let mut tx = self
            .pool
            .begin_with("BEGIN IMMEDIATE")
            .await
            .map_err(db_err)?;
        sqlx::query(
            "UPDATE secret_rotation_items
                SET write_result = CASE write_result WHEN 'pending' THEN 'interrupted'
                                                     ELSE write_result END,
                    redeploy_result = CASE redeploy_result WHEN 'pending' THEN 'interrupted'
                                                           ELSE redeploy_result END
              WHERE rotation_id IN (SELECT id FROM secret_rotations
                                     WHERE status IN ('pending', 'running'))",
        )
        .execute(&mut *tx)
        .await
        .map_err(db_err)?;
        let affected = sqlx::query(
            "UPDATE secret_rotations
                SET status = 'interrupted', finished_at = ?,
                    error_message = COALESCE(error_message, ?)
              WHERE status IN ('pending', 'running')",
        )
        .bind(ts(now))
        .bind(INTERRUPTED)
        .execute(&mut *tx)
        .await
        .map_err(db_err)?
        .rows_affected();
        tx.commit().await.map_err(db_err)?;
        Ok(affected)
    }
}
