CREATE TABLE public.cognito_auth_limits (
    action varchar(16) NOT NULL,
    subject_hash char(64) NOT NULL,
    bucket bigint NOT NULL,
    attempts integer NOT NULL CHECK (attempts > 0),
    updated_at timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT cognito_auth_limits_pkey PRIMARY KEY (action, subject_hash)
);

CREATE INDEX cognito_auth_limits_updated_at_idx ON public.cognito_auth_limits (updated_at);
