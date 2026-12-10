-- Server-side admin login rate limiting.
-- Rollback: DROP FUNCTION public.admin_login_rate_limit(text, boolean);
--           DROP TABLE public.admin_login_rate_limits;

CREATE TABLE public.admin_login_rate_limits (
  key_hash text PRIMARY KEY CHECK (length(key_hash) = 64),
  failure_count integer NOT NULL CHECK (failure_count BETWEEN 1 AND 5),
  window_started_at timestamptz NOT NULL,
  blocked_until timestamptz
);

ALTER TABLE public.admin_login_rate_limits ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.admin_login_rate_limits FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.admin_login_rate_limits TO service_role;

CREATE OR REPLACE FUNCTION public.admin_login_rate_limit(
  p_key_hash text,
  p_success boolean DEFAULT false
)
RETURNS TABLE(blocked boolean, retry_after_seconds integer, failure_count integer)
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_row public.admin_login_rate_limits%ROWTYPE;
BEGIN
  IF p_key_hash IS NULL OR length(p_key_hash) <> 64 OR p_key_hash !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'Invalid rate-limit key';
  END IF;

  IF p_success THEN
    DELETE FROM public.admin_login_rate_limits WHERE key_hash = p_key_hash;
    RETURN QUERY SELECT false, 0, 0;
    RETURN;
  END IF;

  INSERT INTO public.admin_login_rate_limits AS current_limit
    (key_hash, failure_count, window_started_at, blocked_until)
  VALUES
    (p_key_hash, 1, clock_timestamp(), NULL)
  ON CONFLICT (key_hash) DO UPDATE
  SET
    failure_count = CASE
      WHEN current_limit.blocked_until > clock_timestamp() THEN current_limit.failure_count
      WHEN current_limit.window_started_at <= clock_timestamp() - interval '15 minutes' THEN 1
      ELSE current_limit.failure_count + 1
    END,
    window_started_at = CASE
      WHEN current_limit.blocked_until > clock_timestamp() THEN current_limit.window_started_at
      WHEN current_limit.window_started_at <= clock_timestamp() - interval '15 minutes' THEN clock_timestamp()
      ELSE current_limit.window_started_at
    END,
    blocked_until = CASE
      WHEN current_limit.blocked_until > clock_timestamp() THEN current_limit.blocked_until
      WHEN current_limit.window_started_at <= clock_timestamp() - interval '15 minutes' THEN NULL
      WHEN current_limit.failure_count + 1 >= 5 THEN clock_timestamp() + interval '15 minutes'
      ELSE NULL
    END
  RETURNING * INTO v_row;

  RETURN QUERY
  SELECT
    (v_row.blocked_until IS NOT NULL AND v_row.blocked_until > clock_timestamp()),
    CASE WHEN v_row.blocked_until IS NOT NULL AND v_row.blocked_until > clock_timestamp()
      THEN GREATEST(1, CEIL(EXTRACT(EPOCH FROM (v_row.blocked_until - clock_timestamp())))::integer)
      ELSE 0 END,
    v_row.failure_count;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_login_rate_limit(text, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_login_rate_limit(text, boolean) TO service_role;
