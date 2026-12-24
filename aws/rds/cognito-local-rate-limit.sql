GRANT SELECT (action, subject_hash, bucket, attempts, updated_at),
      INSERT (action, subject_hash, bucket, attempts),
      UPDATE (bucket, attempts, updated_at)
ON TABLE public.cognito_auth_limits TO zep_docx_development;
