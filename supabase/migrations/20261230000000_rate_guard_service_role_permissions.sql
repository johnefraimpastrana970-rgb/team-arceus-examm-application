-- PostgREST invokes db_pre_request using the request role. Edge Functions
-- use service_role, which must be allowed to call the guard before it can
-- take the intentional early return that bypasses user-facing limits.
grant usage on schema app_private to service_role;
grant execute on function app_private.api_request_guard() to service_role;
