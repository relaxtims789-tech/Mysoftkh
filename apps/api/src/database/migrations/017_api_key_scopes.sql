-- API key permissions: 'punches' = send attendance (POST /integrations/punches), 'read' = read-only data endpoints.
ALTER TABLE integration_keys ADD COLUMN scopes text[] NOT NULL DEFAULT '{punches}';
