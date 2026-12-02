//! Rotação de segredos ponta a ponta nos casos de uso (SQLite em memória + Railway
//! falso): cadastro, plano, execução, reaplicação, agenda e segredos nunca gravados.

mod common;

use application::error::AppError;
use application::inventory::InstanceRef;
use application::ports::{Clock, SecretRotationRepository};
use application::railway::RailwayError;
use application::secrets::{NewSource, ScheduleInput, SourceChanges};
use chrono::{Duration, Utc};
use common::*;
use domain::ids::{ProjectId, SecretSourceId, ServiceInstanceId};
use domain::secrets::*;
use domain::secrets::{SecretCharset, SecretGenerator};
use infrastructure::sqlite::SqliteSecretRotations;

const DB_URL: &str = "postgres://postgres:senha-velha@kerdos-db.railway.internal:5432/railway";
const TEMPLATE: &str =
    "Host=kerdos-db.railway.internal;Username=postgres;Password={{password}};Database=railway";

fn pair(env: u32, service: u32) -> InstanceRef {
    InstanceRef {
        environment_id: rid(env),
        service_id: rid(service),
    }
}

/// Kerdos (1) em production (10): Kerdos DB (20, Postgres), Kerdos API (21, em
/// execução), Kerdos Worker (22, parado) e o bucket kerdos-files (30).
async fn kerdos(h: &Harness) -> ProjectId {
    h.with_account().await;
    h.railway
        .add_project(1, "Kerdos", Some(900))
        .add_environment(1, 10, "production", false)
        .add_service(1, 20, "Kerdos DB")
        .add_service(1, 21, "Kerdos API")
        .add_service(1, 22, "Kerdos Worker")
        .add_running(1, 10, 20, 100)
        .add_running(1, 10, 21, 101)
        .add_stopped(1, 10, 22, 102)
        .with_image(10, 20, "ghcr.io/railwayapp-templates/postgres-ssl:16")
        .with_variable(10, 20, "PGPASSWORD", "senha-velha")
        .with_variable(10, 20, "DATABASE_URL", DB_URL)
        .with_variable(10, 21, "LEGACY_URL", DB_URL)
        .with_bucket(1, 10, 30, "kerdos-files", ("AK-velha", "SK-velha"));
    let p = h
        .projects
        .register(&rid::<String>(1), None)
        .await
        .unwrap()
        .id;
    h.inventory
        .import(p, &[pair(10, 21), pair(10, 22)])
        .await
        .unwrap();
    p
}

async fn instance(h: &Harness, project: ProjectId, service: &str) -> ServiceInstanceId {
    h.inventory
        .local_instances(Some(project))
        .await
        .unwrap()
        .into_iter()
        .find(|v| v.service.name == service)
        .unwrap()
        .instance
        .id
}

async fn database(h: &Harness, project: ProjectId) -> SecretSourceId {
    h.secrets
        .create_source(NewSource {
            project_id: project,
            railway_environment_id: rid(10),
            display_name: None,
            target: SourceTarget::Database {
                railway_service_id: rid(20),
                engine: DatabaseEngine::Postgres,
            },
        })
        .await
        .unwrap()
        .id
}

fn spec(
    instance: ServiceInstanceId,
    var: &str,
    mode: BindingMode,
    field: Option<SecretField>,
    template: Option<&str>,
) -> BindingSpec {
    BindingSpec {
        service_instance_id: instance,
        variable_name: var.into(),
        mode,
        field,
        template: template.map(str::to_owned),
    }
}

/// Planeja, confirma e espera a rotação terminar.
async fn rotate(
    h: &Harness,
    source: SecretSourceId,
    kind: RotationKind,
) -> (SecretRotation, Vec<SecretRotationItem>) {
    let plan = h.secrets.plan(source, kind).await.unwrap();
    let id = h.secrets.execute(plan.id, "ana").await.unwrap();
    h.secrets.wait_idle().await;
    h.secrets.get_rotation(id).await.unwrap()
}

#[tokio::test]
async fn candidatos_trazem_motor_sugerido_e_buckets() {
    let h = harness().await;
    let p = kerdos(&h).await;
    let envs = h.secrets.candidates(p).await.unwrap();
    assert_eq!(envs.len(), 1);
    let db = envs[0]
        .databases
        .iter()
        .find(|d| d.name == "Kerdos DB")
        .unwrap();
    assert_eq!(db.suggested_engine, Some(DatabaseEngine::Postgres));
    assert_eq!(envs[0].buckets[0].name, "kerdos-files");
}

#[tokio::test]
async fn cadastro_de_fontes_e_duplicidade() {
    let h = harness().await;
    let p = kerdos(&h).await;
    let db = database(&h, p).await;
    let detail = h.secrets.get(db).await.unwrap();
    assert_eq!(detail.summary.source.display_name, "Kerdos DB");
    assert_eq!(detail.summary.environment_name, "production");

    let dup = h
        .secrets
        .create_source(NewSource {
            project_id: p,
            railway_environment_id: rid(10),
            display_name: Some("outro".into()),
            target: SourceTarget::Database {
                railway_service_id: rid(20),
                engine: DatabaseEngine::Postgres,
            },
        })
        .await
        .unwrap_err();
    assert!(matches!(dup, AppError::Conflict(_)), "{dup:?}");

    let bucket = h
        .secrets
        .create_source(NewSource {
            project_id: p,
            railway_environment_id: rid(10),
            display_name: None,
            target: SourceTarget::Bucket {
                railway_bucket_id: rid(30),
            },
        })
        .await
        .unwrap();
    assert_eq!(bucket.display_name, "kerdos-files");
    assert_eq!(bucket.kind().fields().len(), 2);

    let foreign = h
        .secrets
        .create_source(NewSource {
            project_id: p,
            railway_environment_id: rid(10),
            display_name: None,
            target: SourceTarget::Bucket {
                railway_bucket_id: rid(31),
            },
        })
        .await
        .unwrap_err();
    assert!(matches!(foreign, AppError::Validation(_)), "{foreign:?}");
}

#[tokio::test]
async fn vinculos_validados_e_unicos() {
    let h = harness().await;
    let p = kerdos(&h).await;
    let db = database(&h, p).await;
    let api = instance(&h, p, "Kerdos API").await;
    let err = h
        .secrets
        .add_binding(
            db,
            spec(api, "X", BindingMode::Template, None, Some("Password=fixa")),
        )
        .await
        .unwrap_err();
    assert!(matches!(err, AppError::Validation(_)), "{err:?}");
    let err = h
        .secrets
        .add_binding(
            db,
            spec(
                api,
                "X",
                BindingMode::Template,
                None,
                Some("{{secret_access_key}}"),
            ),
        )
        .await
        .unwrap_err();
    assert!(err.to_string().contains("secret_access_key"), "{err}");

    let good = spec(
        api,
        "ConnectionStrings__DefaultConnection",
        BindingMode::Template,
        None,
        Some(TEMPLATE),
    );
    h.secrets.add_binding(db, good.clone()).await.unwrap();
    let dup = h.secrets.add_binding(db, good).await.unwrap_err();
    assert!(matches!(dup, AppError::Conflict(_)), "{dup:?}");
}

#[tokio::test]
async fn plano_com_consumidor_parado() {
    let h = harness().await;
    let p = kerdos(&h).await;
    let db = database(&h, p).await;
    let api = instance(&h, p, "Kerdos API").await;
    let worker = instance(&h, p, "Kerdos Worker").await;
    h.secrets
        .add_binding(
            db,
            spec(
                api,
                "ConnectionStrings__DefaultConnection",
                BindingMode::Template,
                None,
                Some(TEMPLATE),
            ),
        )
        .await
        .unwrap();
    h.secrets
        .add_binding(
            db,
            spec(
                worker,
                "DB_PASSWORD",
                BindingMode::Replace,
                Some(SecretField::Password),
                None,
            ),
        )
        .await
        .unwrap();
    let plan = h.secrets.plan(db, RotationKind::Rotate).await.unwrap();
    let by_service = |name: &str| {
        plan.bindings
            .iter()
            .find(|b| b.service_name == name)
            .unwrap()
    };
    assert_eq!(
        by_service("Kerdos API").redeploy,
        RedeployDecision::Redeploy
    );
    let w = by_service("Kerdos Worker");
    assert_eq!(w.redeploy, RedeployDecision::SkipNotRunning);
    assert!(
        w.warning.as_deref().unwrap().contains("não existe"),
        "{:?}",
        w.warning
    );
    assert!(plan.expires_at > plan.created_at);
    assert!(
        h.railway.secret_mutations().is_empty(),
        "o plano não altera nada"
    );
}

#[tokio::test]
async fn rotacao_do_kerdos_db_aplicada_no_kerdos_api() {
    let h = harness().await;
    let p = kerdos(&h).await;
    let db = database(&h, p).await;
    let api = instance(&h, p, "Kerdos API").await;
    let worker = instance(&h, p, "Kerdos Worker").await;
    h.secrets
        .add_binding(
            db,
            spec(
                api,
                "ConnectionStrings__DefaultConnection",
                BindingMode::Template,
                None,
                Some(TEMPLATE),
            ),
        )
        .await
        .unwrap();
    h.secrets
        .add_binding(
            db,
            spec(
                worker,
                "DB_PASSWORD",
                BindingMode::Value,
                Some(SecretField::Password),
                None,
            ),
        )
        .await
        .unwrap();

    let (rotation, items) = rotate(&h, db, RotationKind::Rotate).await;
    assert_eq!(rotation.status, RotationStatus::Succeeded, "{items:?}");
    assert_eq!(rotation.requested_by, "ana");
    assert_eq!(rotation.trigger, RotationTrigger::Manual);

    let new = h.railway.variable(10, 20, "PGPASSWORD").unwrap();
    assert_ne!(new, "senha-velha");
    assert_eq!(
        h.railway
            .variable(10, 21, "ConnectionStrings__DefaultConnection")
            .unwrap(),
        TEMPLATE.replace("{{password}}", &new)
    );
    assert_eq!(h.railway.variable(10, 22, "DB_PASSWORD").unwrap(), new);

    let mutations = h.railway.secret_mutations();
    assert!(
        mutations[0].starts_with("reset_database_password("),
        "{mutations:?}"
    );
    assert!(mutations[0].ends_with(",postgres)"), "{mutations:?}");
    let redeploys: Vec<_> = mutations
        .iter()
        .filter(|m| m.starts_with("redeploy_service_instance"))
        .collect();
    assert_eq!(
        redeploys.len(),
        1,
        "só o Kerdos API em execução: {mutations:?}"
    );
    assert!(redeploys[0].contains(&rid::<String>(21)));

    let worker_item = items
        .iter()
        .find(|i| i.service_name == "Kerdos Worker")
        .unwrap();
    assert_eq!(worker_item.write_result, StepResult::Succeeded);
    assert_eq!(worker_item.redeploy_result, StepResult::Skipped);
    assert!(
        worker_item
            .error_message
            .as_deref()
            .unwrap()
            .contains("parada")
    );
}

#[tokio::test]
async fn duas_variaveis_no_mesmo_servico_um_redeploy() {
    let h = harness().await;
    let p = kerdos(&h).await;
    let db = database(&h, p).await;
    let api = instance(&h, p, "Kerdos API").await;
    for var in ["A", "B"] {
        h.secrets
            .add_binding(
                db,
                spec(
                    api,
                    var,
                    BindingMode::Value,
                    Some(SecretField::Password),
                    None,
                ),
            )
            .await
            .unwrap();
    }
    let (rotation, items) = rotate(&h, db, RotationKind::Rotate).await;
    assert_eq!(rotation.status, RotationStatus::Succeeded);
    assert!(
        items
            .iter()
            .all(|i| i.redeploy_result == StepResult::Succeeded)
    );
    let mutations = h.railway.secret_mutations();
    assert_eq!(
        mutations
            .iter()
            .filter(|m| m.starts_with("upsert_variable"))
            .count(),
        2
    );
    assert_eq!(
        mutations
            .iter()
            .filter(|m| m.starts_with("redeploy_service_instance"))
            .count(),
        1
    );
}

#[tokio::test]
async fn modo_replace_troca_o_antigo_e_falha_sem_ele() {
    let h = harness().await;
    let p = kerdos(&h).await;
    let db = database(&h, p).await;
    let api = instance(&h, p, "Kerdos API").await;
    let worker = instance(&h, p, "Kerdos Worker").await;
    h.railway
        .with_variable(10, 22, "DATABASE_URL", "${{Kerdos DB.DATABASE_URL}}");
    h.secrets
        .add_binding(
            db,
            spec(
                api,
                "LEGACY_URL",
                BindingMode::Replace,
                Some(SecretField::Password),
                None,
            ),
        )
        .await
        .unwrap();
    h.secrets
        .add_binding(
            db,
            spec(
                worker,
                "DATABASE_URL",
                BindingMode::Replace,
                Some(SecretField::Password),
                None,
            ),
        )
        .await
        .unwrap();
    let (rotation, items) = rotate(&h, db, RotationKind::Rotate).await;
    assert_eq!(rotation.status, RotationStatus::PartiallyFailed);
    let new = h.railway.variable(10, 20, "PGPASSWORD").unwrap();
    assert_eq!(
        h.railway.variable(10, 21, "LEGACY_URL").unwrap(),
        DB_URL.replace("senha-velha", &new)
    );
    let failed = items
        .iter()
        .find(|i| i.service_name == "Kerdos Worker")
        .unwrap();
    assert_eq!(failed.write_result, StepResult::Failed);
    assert_eq!(
        failed.error_message.as_deref(),
        Some("segredo antigo não encontrado na variável")
    );
    assert_eq!(
        h.railway.variable(10, 22, "DATABASE_URL").unwrap(),
        "${{Kerdos DB.DATABASE_URL}}",
        "variável não alterada"
    );
}

#[tokio::test]
async fn reset_na_origem_falha_nada_e_gravado() {
    let h = harness().await;
    let p = kerdos(&h).await;
    let db = database(&h, p).await;
    let api = instance(&h, p, "Kerdos API").await;
    h.secrets
        .add_binding(
            db,
            spec(
                api,
                "A",
                BindingMode::Value,
                Some(SecretField::Password),
                None,
            ),
        )
        .await
        .unwrap();
    h.railway.fail_next(
        "reset_database_password",
        RailwayError::Validation("database type not supported".into()),
    );
    let (rotation, items) = rotate(&h, db, RotationKind::Rotate).await;
    assert_eq!(rotation.status, RotationStatus::Failed);
    assert!(
        rotation
            .error_message
            .as_deref()
            .unwrap()
            .contains("not supported")
    );
    assert_eq!(items[0].write_result, StepResult::Failed);
    assert_eq!(items[0].redeploy_result, StepResult::Skipped);
    assert_eq!(
        h.railway.secret_mutations(),
        [format!(
            "reset_database_password({},{},postgres)",
            rid::<String>(10),
            rid::<String>(20)
        )]
    );
}

#[tokio::test]
async fn resultado_incerto_so_segue_se_a_troca_aconteceu() {
    // Aplicado no Railway, resposta perdida: segue com o valor lido.
    let h = harness().await;
    let p = kerdos(&h).await;
    let db = database(&h, p).await;
    let api = instance(&h, p, "Kerdos API").await;
    h.secrets
        .add_binding(
            db,
            spec(
                api,
                "A",
                BindingMode::Value,
                Some(SecretField::Password),
                None,
            ),
        )
        .await
        .unwrap();
    h.railway.uncertain_op("reset_database_password");
    let (rotation, _) = rotate(&h, db, RotationKind::Rotate).await;
    assert_eq!(rotation.status, RotationStatus::Succeeded);
    assert_eq!(
        h.railway.variable(10, 21, "A"),
        h.railway.variable(10, 20, "PGPASSWORD")
    );

    // Sem efeito constatado: falha sem gravar e sem reenviar o reset.
    let h = harness().await;
    let p = kerdos(&h).await;
    let db = database(&h, p).await;
    let api = instance(&h, p, "Kerdos API").await;
    h.secrets
        .add_binding(
            db,
            spec(
                api,
                "A",
                BindingMode::Value,
                Some(SecretField::Password),
                None,
            ),
        )
        .await
        .unwrap();
    h.railway.fail_next(
        "reset_database_password",
        RailwayError::Uncertain("databasePasswordReset".into()),
    );
    let (rotation, _) = rotate(&h, db, RotationKind::Rotate).await;
    assert_eq!(rotation.status, RotationStatus::Failed);
    assert!(rotation.error_message.unwrap().contains("incerto"));
    assert_eq!(h.railway.secret_mutations().len(), 1);
    assert_eq!(h.railway.variable(10, 21, "A"), None);
}

#[tokio::test]
async fn cluster_ha_aguarda_conclusao() {
    let h = harness().await;
    let p = kerdos(&h).await;
    let db = database(&h, p).await;
    let api = instance(&h, p, "Kerdos API").await;
    h.secrets
        .add_binding(
            db,
            spec(
                api,
                "A",
                BindingMode::Value,
                Some(SecretField::Password),
                None,
            ),
        )
        .await
        .unwrap();
    h.railway
        .with_ha_rotation(10, 20, &[("ROLLING_REPLICAS", None), ("DONE", None)]);
    let (rotation, _) = rotate(&h, db, RotationKind::Rotate).await;
    assert_eq!(rotation.status, RotationStatus::Succeeded);
    let calls = h.railway.calls();
    let progress = calls
        .iter()
        .position(|c| c.starts_with("database_rotation_progress"))
        .unwrap();
    let upsert = calls
        .iter()
        .position(|c| c.starts_with("upsert_variable"))
        .unwrap();
    assert!(progress < upsert, "grava só depois do DONE: {calls:?}");

    h.railway
        .with_ha_rotation(10, 20, &[("FAILED", Some("replica unreachable"))]);
    let (rotation, items) = rotate(&h, db, RotationKind::Rotate).await;
    assert_eq!(rotation.status, RotationStatus::Failed);
    assert!(
        rotation
            .error_message
            .unwrap()
            .contains("replica unreachable")
    );
    assert_eq!(items[0].write_result, StepResult::Failed);
}

#[tokio::test]
async fn reaplicacao_corrige_consumidor_sem_novo_reset() {
    let h = harness().await;
    let p = kerdos(&h).await;
    let db = database(&h, p).await;
    let api = instance(&h, p, "Kerdos API").await;
    let worker = instance(&h, p, "Kerdos Worker").await;
    h.secrets
        .add_binding(
            db,
            spec(
                api,
                "A",
                BindingMode::Value,
                Some(SecretField::Password),
                None,
            ),
        )
        .await
        .unwrap();
    h.secrets
        .add_binding(
            db,
            spec(
                worker,
                "W",
                BindingMode::Template,
                None,
                Some("pw={{password}}"),
            ),
        )
        .await
        .unwrap();
    h.secrets
        .add_binding(
            db,
            spec(
                api,
                "LEGACY_URL",
                BindingMode::Replace,
                Some(SecretField::Password),
                None,
            ),
        )
        .await
        .unwrap();
    h.railway.fail_next(
        "upsert_variable",
        RailwayError::Unavailable("simulado".into()),
    );
    let (first, _) = rotate(&h, db, RotationKind::Rotate).await;
    assert_eq!(first.status, RotationStatus::PartiallyFailed);
    assert_eq!(h.railway.variable(10, 21, "A"), None);
    let resets = |h: &Harness| {
        h.railway
            .secret_mutations()
            .iter()
            .filter(|m| m.starts_with("reset_"))
            .count()
    };
    assert_eq!(resets(&h), 1);

    let plan = h.secrets.plan(db, RotationKind::Reapply).await.unwrap();
    let legacy = plan
        .bindings
        .iter()
        .find(|b| b.variable_name == "LEGACY_URL")
        .unwrap();
    assert!(legacy.warning.as_deref().unwrap().contains("replace"));
    let id = h.secrets.execute(plan.id, "ana").await.unwrap();
    h.secrets.wait_idle().await;
    let (again, items) = h.secrets.get_rotation(id).await.unwrap();
    assert_eq!(again.kind, RotationKind::Reapply);
    assert_eq!(again.status, RotationStatus::Succeeded, "{items:?}");
    assert_eq!(resets(&h), 1, "sem novo reset");
    let current = h.railway.variable(10, 20, "PGPASSWORD").unwrap();
    assert_eq!(h.railway.variable(10, 21, "A").unwrap(), current);
    assert_eq!(
        h.railway.variable(10, 22, "W").unwrap(),
        format!("pw={current}")
    );
    let skipped = items
        .iter()
        .find(|i| i.variable_name == "LEGACY_URL")
        .unwrap();
    assert_eq!(skipped.write_result, StepResult::Skipped);
}

#[tokio::test]
async fn rotacao_de_bucket_com_template_de_duas_chaves() {
    let h = harness().await;
    let p = kerdos(&h).await;
    let api = instance(&h, p, "Kerdos API").await;
    let bucket = h
        .secrets
        .create_source(NewSource {
            project_id: p,
            railway_environment_id: rid(10),
            display_name: None,
            target: SourceTarget::Bucket {
                railway_bucket_id: rid(30),
            },
        })
        .await
        .unwrap()
        .id;
    h.secrets
        .add_binding(
            bucket,
            spec(
                api,
                "S3",
                BindingMode::Template,
                None,
                Some("{{access_key_id}}:{{secret_access_key}}"),
            ),
        )
        .await
        .unwrap();
    let (rotation, _) = rotate(&h, bucket, RotationKind::Rotate).await;
    assert_eq!(rotation.status, RotationStatus::Succeeded);
    let (ak, sk) = h.railway.bucket_keys_of(10, 30).unwrap();
    assert_ne!(ak, "AK-velha");
    assert_eq!(
        h.railway.variable(10, 21, "S3").unwrap(),
        format!("{ak}:{sk}")
    );
}

#[tokio::test]
async fn plano_expirado_reusado_ou_com_vinculos_alterados() {
    let h = harness().await;
    let p = kerdos(&h).await;
    let db = database(&h, p).await;
    let api = instance(&h, p, "Kerdos API").await;
    h.secrets
        .add_binding(
            db,
            spec(
                api,
                "A",
                BindingMode::Value,
                Some(SecretField::Password),
                None,
            ),
        )
        .await
        .unwrap();
    let plan = h.secrets.plan(db, RotationKind::Rotate).await.unwrap();
    h.secrets.execute(plan.id, "ana").await.unwrap();
    h.secrets.wait_idle().await;
    let reused = h.secrets.execute(plan.id, "ana").await.unwrap_err();
    assert!(matches!(reused, AppError::Conflict(_)), "{reused:?}");

    let plan = h.secrets.plan(db, RotationKind::Rotate).await.unwrap();
    h.secrets
        .add_binding(
            db,
            spec(
                api,
                "B",
                BindingMode::Value,
                Some(SecretField::Password),
                None,
            ),
        )
        .await
        .unwrap();
    let changed = h.secrets.execute(plan.id, "ana").await.unwrap_err();
    assert!(
        changed.to_string().contains("vínculos mudaram"),
        "{changed}"
    );
}

#[tokio::test]
async fn fonte_com_rotacao_ativa_recusa_outra() {
    let h = harness().await;
    let p = kerdos(&h).await;
    let db = database(&h, p).await;
    let plan = h.secrets.plan(db, RotationKind::Rotate).await.unwrap();
    // Simula uma rotação em andamento (ex.: disparada por outro usuário).
    let other = h.secrets.plan(db, RotationKind::Rotate).await.unwrap();
    let id = h.secrets.execute(other.id, "bia").await.unwrap();
    let repo = SqliteSecretRotations::new(h.pool.clone());
    h.secrets.wait_idle().await;
    let (mut running, _) = repo.get(id).await.unwrap().unwrap();
    running.status = RotationStatus::Running;
    repo.update(&running).await.unwrap();

    let err = h.secrets.execute(plan.id, "ana").await.unwrap_err();
    assert!(matches!(err, AppError::Conflict(_)), "{err:?}");
    let err = h.secrets.delete_source(db).await.unwrap_err();
    assert!(matches!(err, AppError::Conflict(_)), "{err:?}");

    // Reinício: a rotação vira `interrupted` e a fonte é liberada.
    let interrupted = railway_manager::recover(&h.pool).await.unwrap();
    assert_eq!(interrupted, 1);
    let (after, _) = repo.get(id).await.unwrap().unwrap();
    assert_eq!(after.status, RotationStatus::Interrupted);
    h.secrets.delete_source(db).await.unwrap();
}

#[tokio::test]
async fn segredos_nunca_persistidos_e_erros_redigidos() {
    let h = harness().await;
    let p = kerdos(&h).await;
    let db = database(&h, p).await;
    let api = instance(&h, p, "Kerdos API").await;
    h.secrets
        .add_binding(
            db,
            spec(
                api,
                "A",
                BindingMode::Value,
                Some(SecretField::Password),
                None,
            ),
        )
        .await
        .unwrap();
    h.secrets
        .add_binding(
            db,
            spec(
                api,
                "LEGACY_URL",
                BindingMode::Replace,
                Some(SecretField::Password),
                None,
            ),
        )
        .await
        .unwrap();
    // O fake gera `nova-senha-1` no primeiro reset.
    h.railway.fail_variable(
        "A",
        RailwayError::Validation("invalid value 'nova-senha-1' (old: senha-velha)".into()),
    );
    let (rotation, items) = rotate(&h, db, RotationKind::Rotate).await;
    assert_eq!(rotation.status, RotationStatus::PartiallyFailed);
    let failed = items.iter().find(|i| i.variable_name == "A").unwrap();
    let message = failed.error_message.as_deref().unwrap();
    assert!(message.contains("[REDACTED]"), "{message}");

    let dump: Vec<String> = sqlx::query_scalar(
        "SELECT COALESCE(payload_json, '') FROM secret_rotation_plans
         UNION ALL SELECT COALESCE(error_message, '') || source_name FROM secret_rotations
         UNION ALL SELECT COALESCE(error_message, '') || variable_name || COALESCE(template, '')
                    FROM secret_rotation_items
         UNION ALL SELECT variable_name || COALESCE(template, '') FROM secret_bindings",
    )
    .fetch_all(&h.pool)
    .await
    .unwrap();
    let dump = dump.join("\n");
    for secret in ["nova-senha-1", "senha-velha"] {
        assert!(!dump.contains(secret), "{secret} gravado: {dump}");
    }
}

#[tokio::test]
async fn rotacao_periodica_dispara_uma_vez_e_pula_sem_vinculos() {
    // Segundos inteiros: o banco grava milissegundos.
    let start = chrono::DateTime::from_timestamp(Utc::now().timestamp(), 0).unwrap();
    let h = scheduling_harness(start).await;
    let clock = h.clock.clone().unwrap();
    let p = kerdos(&h).await;
    let db = database(&h, p).await;
    let api = instance(&h, p, "Kerdos API").await;
    h.secrets
        .update_source(
            db,
            SourceChanges {
                schedule: Some(Some(ScheduleInput {
                    interval_days: 30,
                    enabled: true,
                })),
                ..SourceChanges::default()
            },
        )
        .await
        .unwrap();

    // Vence sem vínculos: registrada como `skipped`.
    clock.set(clock.now() + Duration::days(31));
    h.scheduler.tick(clock.now()).await.unwrap();
    let history = h.secrets.history(db, 1, 10).await.unwrap();
    assert_eq!(history.items[0].status, RotationStatus::Skipped);
    assert_eq!(history.items[0].trigger, RotationTrigger::Schedule);

    h.secrets
        .add_binding(
            db,
            spec(
                api,
                "A",
                BindingMode::Value,
                Some(SecretField::Password),
                None,
            ),
        )
        .await
        .unwrap();
    // 100 dias fora do ar: uma única execução, próxima em 30 dias.
    clock.set(clock.now() + Duration::days(100));
    let now = clock.now();
    h.scheduler.tick(now).await.unwrap();
    h.scheduler.tick(now).await.unwrap();
    h.secrets.wait_idle().await;
    let history = h.secrets.history(db, 1, 10).await.unwrap();
    assert_eq!(history.total, 2);
    assert_eq!(history.items[0].status, RotationStatus::Succeeded);
    assert_eq!(history.items[0].requested_by, "agendador");
    let source = h.secrets.get(db).await.unwrap().summary.source;
    assert_eq!(
        source.schedule.unwrap().next_rotation_at,
        Some(now + Duration::days(30))
    );

    // Pausada: nada roda.
    h.secrets
        .update_source(
            db,
            SourceChanges {
                schedule: Some(Some(ScheduleInput {
                    interval_days: 30,
                    enabled: false,
                })),
                ..SourceChanges::default()
            },
        )
        .await
        .unwrap();
    clock.set(clock.now() + Duration::days(40));
    h.scheduler.tick(clock.now()).await.unwrap();
    h.secrets.wait_idle().await;
    assert_eq!(h.secrets.history(db, 1, 10).await.unwrap().total, 2);
}

#[tokio::test]
async fn remover_fonte_preserva_historico() {
    let h = harness().await;
    let p = kerdos(&h).await;
    let db = database(&h, p).await;
    let (rotation, _) = rotate(&h, db, RotationKind::Rotate).await;
    h.secrets.delete_source(db).await.unwrap();
    let (kept, _) = h.secrets.get_rotation(rotation.id).await.unwrap();
    assert_eq!(kept.source_id, None);
    assert_eq!(kept.source_name, "Kerdos DB");
}

// ---------- fonte personalizada ----------

async fn custom(
    h: &Harness,
    project: ProjectId,
    service: u32,
    var: &str,
) -> Result<SecretSourceId, AppError> {
    h.secrets
        .create_source(NewSource {
            project_id: project,
            railway_environment_id: rid(10),
            display_name: None,
            target: SourceTarget::Custom {
                railway_service_id: rid(service),
                service_name: String::new(),
                variable_name: var.into(),
                generator: SecretGenerator::default(),
            },
        })
        .await
        .map(|s| s.id)
}

#[tokio::test]
async fn fonte_personalizada_gera_grava_na_origem_e_propaga() {
    let h = harness().await;
    let p = kerdos(&h).await;
    h.railway.with_variable(10, 21, "JWT_SECRET", "jwt-velho");
    let src = custom(&h, p, 21, "JWT_SECRET").await.unwrap();
    let detail = h.secrets.get(src).await.unwrap();
    assert_eq!(
        detail.summary.source.display_name,
        "Kerdos API · JWT_SECRET"
    );
    let worker = instance(&h, p, "Kerdos Worker").await;
    h.secrets
        .add_binding(
            src,
            spec(
                worker,
                "AUTH_HEADER",
                BindingMode::Template,
                None,
                Some("Bearer {{secret}}"),
            ),
        )
        .await
        .unwrap();

    let plan = h.secrets.plan(src, RotationKind::Rotate).await.unwrap();
    let origin = plan.source.as_ref().unwrap();
    assert_eq!(origin.service_name, "Kerdos API");
    assert_eq!(origin.redeploy, RedeployDecision::Redeploy);
    let id = h.secrets.execute(plan.id, "ana").await.unwrap();
    h.secrets.wait_idle().await;
    let (rotation, items) = h.secrets.get_rotation(id).await.unwrap();
    assert_eq!(rotation.status, RotationStatus::Succeeded, "{items:?}");

    let new = h.railway.variable(10, 21, "JWT_SECRET").unwrap();
    assert_ne!(new, "jwt-velho");
    assert_eq!(new.len(), 48);
    assert!(new.chars().all(|c| c.is_ascii_alphanumeric()), "{new}");
    assert_eq!(
        h.railway.variable(10, 22, "AUTH_HEADER").unwrap(),
        format!("Bearer {new}")
    );
    // Origem: primeiro item, gravado e redeployado (em execução); worker parado não.
    assert_eq!(items[0].binding_id, None);
    assert_eq!(items[0].variable_name, "JWT_SECRET");
    assert_eq!(items[0].write_result, StepResult::Succeeded);
    assert_eq!(items[0].redeploy_result, StepResult::Succeeded);
    assert_eq!(items[1].redeploy_result, StepResult::Skipped);
    let mutations = h.railway.secret_mutations();
    assert!(
        mutations[0].starts_with("upsert_variable("),
        "{mutations:?}"
    );
    assert!(mutations[0].ends_with(",JWT_SECRET)"), "{mutations:?}");
    assert!(!mutations.iter().any(|m| m.starts_with("reset_")));
    assert_eq!(
        mutations
            .iter()
            .filter(|m| m.starts_with("redeploy_service_instance"))
            .count(),
        1
    );
}

#[tokio::test]
async fn fonte_personalizada_varias_variaveis_no_mesmo_servico() {
    let h = harness().await;
    let p = kerdos(&h).await;
    custom(&h, p, 21, "JWT_SECRET").await.unwrap();
    custom(&h, p, 21, "API_KEY").await.unwrap();
    let dup = custom(&h, p, 21, "JWT_SECRET").await.unwrap_err();
    assert!(matches!(dup, AppError::Conflict(_)), "{dup:?}");
    // O banco no mesmo serviço não conflita com variáveis personalizadas dele.
    custom(&h, p, 20, "EXTRA").await.unwrap();
    database(&h, p).await;
    let bad = custom(&h, p, 21, "1INVALIDA").await.unwrap_err();
    assert!(matches!(bad, AppError::Validation(_)), "{bad:?}");
}

#[tokio::test]
async fn fonte_personalizada_gerador_configuravel_e_reaplicacao() {
    let h = harness().await;
    let p = kerdos(&h).await;
    let src = custom(&h, p, 21, "JWT_SECRET").await.unwrap();
    h.secrets
        .update_source(
            src,
            SourceChanges {
                generator: Some(SecretGenerator {
                    length: 16,
                    charset: SecretCharset::Hex,
                }),
                ..SourceChanges::default()
            },
        )
        .await
        .unwrap();
    let worker = instance(&h, p, "Kerdos Worker").await;
    h.secrets
        .add_binding(
            src,
            spec(
                worker,
                "K",
                BindingMode::Value,
                Some(SecretField::Secret),
                None,
            ),
        )
        .await
        .unwrap();
    rotate(&h, src, RotationKind::Rotate).await;
    let new = h.railway.variable(10, 21, "JWT_SECRET").unwrap();
    assert_eq!(new.len(), 16);
    assert!(new.chars().all(|c| c.is_ascii_hexdigit()), "{new}");

    h.railway.with_variable(10, 22, "K", "desatualizado");
    let upserts = |h: &Harness| {
        h.railway
            .secret_mutations()
            .iter()
            .filter(|m| m.ends_with(",JWT_SECRET)"))
            .count()
    };
    let before = upserts(&h);
    let (again, items) = rotate(&h, src, RotationKind::Reapply).await;
    assert_eq!(again.status, RotationStatus::Succeeded, "{items:?}");
    assert_eq!(upserts(&h), before, "origem não é regravada na reaplicação");
    assert_eq!(items[0].write_result, StepResult::Skipped);
    assert_eq!(h.railway.variable(10, 22, "K").unwrap(), new);
}

#[tokio::test]
async fn fonte_personalizada_resultado_incerto_sem_gravacao_falha() {
    let h = harness().await;
    let p = kerdos(&h).await;
    let src = custom(&h, p, 21, "JWT_SECRET").await.unwrap();
    let worker = instance(&h, p, "Kerdos Worker").await;
    h.secrets
        .add_binding(
            src,
            spec(
                worker,
                "K",
                BindingMode::Value,
                Some(SecretField::Secret),
                None,
            ),
        )
        .await
        .unwrap();
    h.railway.fail_next(
        "upsert_variable",
        RailwayError::Uncertain("variableUpsert".into()),
    );
    let (rotation, items) = rotate(&h, src, RotationKind::Rotate).await;
    assert_eq!(rotation.status, RotationStatus::Failed);
    assert!(rotation.error_message.unwrap().contains("incerto"));
    assert_eq!(h.railway.variable(10, 22, "K"), None);
    assert!(items.iter().all(|i| i.write_result == StepResult::Failed));
}
