-- no-transaction
-- Fontes de segredo personalizadas (variável de qualquer serviço, valor gerado aqui).
-- SQLite não altera CHECK: reconstrói `secret_sources`, `secret_bindings` e
-- `secret_rotations` pelo procedimento oficial, preservando os dados.
-- Com as chaves estrangeiras desligadas, os DROP não apagam vínculos, rotações e
-- itens em cascata; as referências por nome voltam a valer após o RENAME.

PRAGMA foreign_keys = OFF;

BEGIN;

CREATE TABLE secret_sources_new (
    id                     TEXT PRIMARY KEY NOT NULL,
    project_id             TEXT NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
    environment_id         TEXT NOT NULL REFERENCES environments (id) ON DELETE CASCADE,
    kind                   TEXT NOT NULL CHECK (kind IN ('database', 'bucket', 'custom')),
    engine                 TEXT CHECK (engine IN ('postgres', 'mysql', 'redis', 'mongo')),
    railway_service_id     TEXT,
    railway_bucket_id      TEXT,
    -- Fonte personalizada: variável do serviço e gerador do novo valor.
    service_name           TEXT,
    variable_name          TEXT,
    secret_length          INTEGER CHECK (secret_length BETWEEN 16 AND 256),
    secret_charset         TEXT CHECK (secret_charset IN ('alphanumeric', 'hex')),
    display_name           TEXT NOT NULL,
    schedule_interval_days INTEGER CHECK (schedule_interval_days BETWEEN 1 AND 365),
    schedule_enabled       INTEGER NOT NULL DEFAULT 0,
    next_rotation_at       TEXT,
    created_at             TEXT NOT NULL,
    updated_at             TEXT NOT NULL,
    UNIQUE (environment_id, railway_bucket_id),
    CHECK ((kind = 'database') = (engine IS NOT NULL)),
    CHECK ((kind = 'bucket') = (railway_bucket_id IS NOT NULL)),
    CHECK ((kind = 'bucket') = (railway_service_id IS NULL)),
    CHECK ((kind = 'custom') = (variable_name IS NOT NULL)),
    CHECK ((kind = 'custom') = (service_name IS NOT NULL AND secret_length IS NOT NULL
                                AND secret_charset IS NOT NULL)),
    CHECK (schedule_enabled = 0 OR schedule_interval_days IS NOT NULL)
);

INSERT INTO secret_sources_new (id, project_id, environment_id, kind, engine, railway_service_id,
                                railway_bucket_id, display_name, schedule_interval_days,
                                schedule_enabled, next_rotation_at, created_at, updated_at)
SELECT id, project_id, environment_id, kind, engine, railway_service_id,
       railway_bucket_id, display_name, schedule_interval_days,
       schedule_enabled, next_rotation_at, created_at, updated_at
  FROM secret_sources;

DROP TABLE secret_sources;

ALTER TABLE secret_sources_new RENAME TO secret_sources;

-- Um banco é fonte uma vez por ambiente; um serviço pode ter várias variáveis personalizadas.
CREATE UNIQUE INDEX secret_sources_service
    ON secret_sources (environment_id, railway_service_id, COALESCE(variable_name, ''))
    WHERE railway_service_id IS NOT NULL;

CREATE INDEX secret_sources_due ON secret_sources (schedule_enabled, next_rotation_at);

CREATE TABLE secret_bindings_new (
    id                  TEXT PRIMARY KEY NOT NULL,
    source_id           TEXT NOT NULL REFERENCES secret_sources (id) ON DELETE CASCADE,
    service_instance_id TEXT NOT NULL REFERENCES service_instances (id) ON DELETE CASCADE,
    variable_name       TEXT NOT NULL,
    mode                TEXT NOT NULL CHECK (mode IN ('value', 'template', 'replace')),
    field               TEXT CHECK (field IN ('password', 'access_key_id', 'secret_access_key',
                                              'secret')),
    template            TEXT,
    UNIQUE (source_id, service_instance_id, variable_name),
    CHECK ((mode = 'template') = (template IS NOT NULL)),
    CHECK ((mode = 'template') = (field IS NULL))
);

INSERT INTO secret_bindings_new (id, source_id, service_instance_id, variable_name, mode, field,
                                 template)
SELECT id, source_id, service_instance_id, variable_name, mode, field, template
  FROM secret_bindings
 ORDER BY rowid;

DROP TABLE secret_bindings;

ALTER TABLE secret_bindings_new RENAME TO secret_bindings;

CREATE TABLE secret_rotations_new (
    id                     TEXT PRIMARY KEY NOT NULL,
    source_id              TEXT REFERENCES secret_sources (id) ON DELETE SET NULL,
    -- Cópias do momento da execução: o histórico sobrevive à remoção da fonte.
    source_name            TEXT NOT NULL,
    project_name           TEXT NOT NULL,
    environment_name       TEXT NOT NULL,
    railway_project_id     TEXT NOT NULL,
    railway_environment_id TEXT NOT NULL,
    source_kind            TEXT NOT NULL CHECK (source_kind IN ('database', 'bucket', 'custom')),
    engine                 TEXT,
    railway_service_id     TEXT,
    railway_bucket_id      TEXT,
    service_name           TEXT,
    variable_name          TEXT,
    secret_length          INTEGER,
    secret_charset         TEXT,
    kind                   TEXT NOT NULL CHECK (kind IN ('rotate', 'reapply')),
    trigger                TEXT NOT NULL CHECK (trigger IN ('manual', 'schedule')),
    requested_by           TEXT NOT NULL,
    plan_id                TEXT UNIQUE REFERENCES secret_rotation_plans (id),
    status                 TEXT NOT NULL
                           CHECK (status IN ('pending', 'running', 'succeeded', 'partially_failed',
                                             'failed', 'skipped', 'interrupted')),
    error_message          TEXT,
    created_at             TEXT NOT NULL,
    started_at             TEXT,
    finished_at            TEXT
);

INSERT INTO secret_rotations_new (id, source_id, source_name, project_name, environment_name,
                                  railway_project_id, railway_environment_id, source_kind, engine,
                                  railway_service_id, railway_bucket_id, kind, trigger,
                                  requested_by, plan_id, status, error_message, created_at,
                                  started_at, finished_at)
SELECT id, source_id, source_name, project_name, environment_name,
       railway_project_id, railway_environment_id, source_kind, engine,
       railway_service_id, railway_bucket_id, kind, trigger,
       requested_by, plan_id, status, error_message, created_at,
       started_at, finished_at
  FROM secret_rotations
 ORDER BY rowid;

DROP TABLE secret_rotations;

ALTER TABLE secret_rotations_new RENAME TO secret_rotations;

CREATE INDEX secret_rotations_source ON secret_rotations (source_id, created_at DESC);

-- Bloqueio persistente: uma fonte participa de no máximo uma rotação ativa.
CREATE UNIQUE INDEX secret_rotations_active_source
    ON secret_rotations (source_id)
    WHERE status IN ('pending', 'running');

COMMIT;

PRAGMA foreign_keys = ON;
