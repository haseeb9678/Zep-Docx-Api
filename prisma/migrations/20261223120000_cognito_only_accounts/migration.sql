BEGIN;

SET LOCAL lock_timeout = '5s';

LOCK TABLE public.auth_refresh_tokens, public.auth_security_tokens, public.auth_identities IN ACCESS EXCLUSIVE MODE;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM public.auth_refresh_tokens)
        OR EXISTS (SELECT 1 FROM public.auth_security_tokens)
        OR EXISTS (SELECT 1 FROM public.auth_identities WHERE provider <> 'COGNITO' OR password_hash IS NOT NULL)
    THEN
        RAISE EXCEPTION 'Legacy authentication records remain. Review them before applying this migration.';
    END IF;
END $$;

DROP TABLE public.auth_refresh_tokens;
DROP TABLE public.auth_security_tokens;
ALTER TABLE public.auth_identities DROP COLUMN password_hash;
DROP TYPE public."AuthTokenKind";

CREATE TYPE public."AuthProvider_cognito" AS ENUM ('COGNITO');
ALTER TABLE public.auth_identities
    ALTER COLUMN provider TYPE public."AuthProvider_cognito"
    USING (provider::text::public."AuthProvider_cognito");
DROP TYPE public."AuthProvider";
ALTER TYPE public."AuthProvider_cognito" RENAME TO "AuthProvider";

COMMIT;
