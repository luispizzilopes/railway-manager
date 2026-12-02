//! Guarda: os `.graphql` só podem declarar as mutations de desligar/iniciar e as da
//! rotação de segredos, com as salvaguardas de cada uma.

use std::collections::BTreeSet;
use std::path::Path;

const ALLOWED: [&str; 7] = [
    "deploymentRemove",
    "deploymentStop",
    "deploymentRedeploy",
    "databasePasswordReset",
    "bucketCredentialsReset",
    "variableUpsert",
    "serviceInstanceRedeploy",
];

/// Argumentos literais obrigatórios por mutation: gravar variável nunca dispara deploy
/// e o reset do bucket nunca redeploya dependentes não vinculados.
const REQUIRED_ARGS: [(&str, &str); 2] = [
    ("variableUpsert", "skipDeploys: true"),
    ("bucketCredentialsReset", "redeployDependents: false"),
];

/// Viola alguma salvaguarda de `REQUIRED_ARGS`? Retorna a mutation em falta.
fn missing_required_arg(source: &str) -> Option<&'static str> {
    let fields = mutation_fields(source);
    let compact = |s: &str| s.chars().filter(|c| !c.is_whitespace()).collect::<String>();
    let doc = compact(&strip(source));
    REQUIRED_ARGS
        .iter()
        .find(|(field, arg)| fields.iter().any(|f| f == field) && !doc.contains(&compact(arg)))
        .map(|(field, _)| *field)
}

/// Remove comentários (`# ...`) e strings, preservando a estrutura de chaves.
fn strip(source: &str) -> String {
    let mut out = String::with_capacity(source.len());
    let mut chars = source.chars().peekable();
    while let Some(c) = chars.next() {
        match c {
            '#' => {
                for c in chars.by_ref() {
                    if c == '\n' {
                        out.push('\n');
                        break;
                    }
                }
            }
            '"' => {
                let mut escaped = false;
                for c in chars.by_ref() {
                    if c == '"' && !escaped {
                        break;
                    }
                    escaped = c == '\\' && !escaped;
                }
                out.push_str("\"\"");
            }
            c => out.push(c),
        }
    }
    out
}

/// Campos de primeiro nível de cada operação `mutation` do documento.
fn mutation_fields(source: &str) -> Vec<String> {
    let doc = strip(source);
    let bytes: Vec<char> = doc.chars().collect();
    let mut fields = Vec::new();
    let mut i = 0;
    let mut depth = 0usize;
    let mut in_mutation = false;
    let mut paren = 0usize;
    while i < bytes.len() {
        let c = bytes[i];
        if c.is_alphabetic() || c == '_' {
            let start = i;
            while i < bytes.len() && (bytes[i].is_alphanumeric() || bytes[i] == '_') {
                i += 1;
            }
            let word: String = bytes[start..i].iter().collect();
            if depth == 0 && paren == 0 && word == "mutation" {
                in_mutation = true;
            } else if in_mutation && depth == 1 && paren == 0 {
                // Alias (`alias: campo`) → o campo real vem depois dos dois-pontos.
                let mut j = i;
                while j < bytes.len() && bytes[j].is_whitespace() {
                    j += 1;
                }
                if bytes.get(j) != Some(&':') && word != "on" {
                    fields.push(word);
                }
            }
            continue;
        }
        match c {
            '(' => paren += 1,
            ')' => paren = paren.saturating_sub(1),
            '{' if paren == 0 => depth += 1,
            '}' if paren == 0 => {
                depth -= 1;
                if depth == 0 {
                    in_mutation = false;
                }
            }
            _ => {}
        }
        i += 1;
    }
    fields
}

#[test]
fn somente_mutations_permitidas() {
    let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("graphql");
    let mut found = BTreeSet::new();
    let mut files = 0;
    for entry in std::fs::read_dir(&dir).unwrap() {
        let path = entry.unwrap().path();
        if path.extension().is_some_and(|e| e == "graphql") {
            files += 1;
            let source = std::fs::read_to_string(&path).unwrap();
            for field in mutation_fields(&source) {
                assert!(
                    ALLOWED.contains(&field.as_str()),
                    "{}: mutation `{field}` fora da lista permitida {ALLOWED:?}",
                    path.display()
                );
                found.insert(field);
            }
        }
    }
    assert!(files >= 13, "esperava os .graphql em {}", dir.display());
    for entry in std::fs::read_dir(&dir).unwrap() {
        let path = entry.unwrap().path();
        if path.extension().is_some_and(|e| e == "graphql") {
            let source = std::fs::read_to_string(&path).unwrap();
            assert_eq!(missing_required_arg(&source), None, "{}", path.display());
        }
    }
    assert_eq!(found, ALLOWED.iter().map(|s| s.to_string()).collect());
}

#[test]
fn detector_acusa_mutation_proibida() {
    let doc = r#"
        # deploymentRemove em comentário não conta
        mutation Bad($id: String!) {
          ok: deploymentRemove(id: $id)
          serviceDelete(id: $id)
          projectDelete(id: "x { y }")
        }
        query Q { project(id: "1") { id } }
    "#;
    assert_eq!(
        mutation_fields(doc),
        ["deploymentRemove", "serviceDelete", "projectDelete"]
    );
}

#[test]
fn mutation_de_cobranca_e_proibida() {
    let doc = r#"
        mutation Limit($input: UsageLimitSetInput!) {
          usageLimitSet(input: $input)
        }
    "#;
    let fields = mutation_fields(doc);
    assert_eq!(fields, ["usageLimitSet"]);
    assert!(!ALLOWED.contains(&fields[0].as_str()));
}

#[test]
fn consultas_de_custo_sao_somente_leitura() {
    let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("graphql");
    for name in [
        "project_usage.graphql",
        "estimated_usage.graphql",
        "billing_period.graphql",
    ] {
        let source = std::fs::read_to_string(dir.join(name)).unwrap();
        assert!(
            mutation_fields(&source).is_empty(),
            "{name} declara mutation"
        );
        assert!(strip(&source).trim_start().starts_with("query"), "{name}");
    }
}

#[test]
fn exclusao_ou_substituicao_de_variaveis_e_proibida() {
    for doc in [
        "mutation D($input: VariableDeleteInput!) { variableDelete(input: $input) }",
        "mutation C($input: VariableCollectionUpsertInput!) { variableCollectionUpsert(input: $input) }",
    ] {
        let fields = mutation_fields(doc);
        assert_eq!(fields.len(), 1);
        assert!(!ALLOWED.contains(&fields[0].as_str()), "{doc}");
    }
}

#[test]
fn gravacao_de_variavel_exige_pular_deploy() {
    let without = r#"
        mutation V($p: String!, $e: String!, $s: String!, $n: String!, $v: String!) {
          variableUpsert(input: { projectId: $p, environmentId: $e, serviceId: $s, name: $n, value: $v })
        }
    "#;
    assert_eq!(missing_required_arg(without), Some("variableUpsert"));
    // Comentário não conta como argumento.
    let commented = r#"
        # skipDeploys: true
        mutation V($input: VariableUpsertInput!) { variableUpsert(input: $input) }
    "#;
    assert_eq!(missing_required_arg(commented), Some("variableUpsert"));
    let with = r#"
        mutation V($p: String!, $e: String!, $s: String!, $n: String!, $v: String!) {
          variableUpsert(input: { projectId: $p, environmentId: $e, serviceId: $s,
                                  name: $n, value: $v, skipDeploys:   true })
        }
    "#;
    assert_eq!(missing_required_arg(with), None);
}

#[test]
fn reset_de_bucket_nao_redeploya_dependentes() {
    let doc = r#"
        mutation B($p: String!, $e: String!, $b: String!) {
          bucketCredentialsReset(projectId: $p, environmentId: $e, bucketId: $b, redeployDependents: true) { accessKeyId }
        }
    "#;
    assert_eq!(missing_required_arg(doc), Some("bucketCredentialsReset"));
}
