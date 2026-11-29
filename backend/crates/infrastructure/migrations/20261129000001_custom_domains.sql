-- Domínios personalizados da última leitura (lista JSON).
ALTER TABLE service_instances ADD COLUMN custom_domains TEXT NOT NULL DEFAULT '[]';
