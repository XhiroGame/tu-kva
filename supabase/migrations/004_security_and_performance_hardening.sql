-- 004_security_and_performance_hardening.sql
-- Hardens RLS helper function (private schema + fixed search_path), optimizes RLS initplan,
-- removes duplicate permissive SELECT policies on playlist_queue, and adds covering index on song_id.

CREATE SCHEMA IF NOT EXISTS private;

CREATE OR REPLACE FUNCTION private.get_my_business_id()
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT business_id FROM public.users WHERE id = (SELECT auth.uid())
$$;

REVOKE ALL ON SCHEMA private FROM PUBLIC;
GRANT USAGE ON SCHEMA private TO authenticated, service_role;
REVOKE ALL ON FUNCTION private.get_my_business_id() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.get_my_business_id() TO authenticated, service_role;

DROP POLICY IF EXISTS "Admin can view own business" ON public.businesses;
CREATE POLICY "Admin can view own business"
  ON public.businesses
  FOR SELECT
  TO authenticated
  USING (id = (SELECT private.get_my_business_id()));

DROP POLICY IF EXISTS "Admin can view own user" ON public.users;
CREATE POLICY "Admin can view own user"
  ON public.users
  FOR SELECT
  TO authenticated
  USING (id = (SELECT auth.uid()));

DROP POLICY IF EXISTS "Admin can manage own tables" ON public.tables;
CREATE POLICY "Admin can manage own tables"
  ON public.tables
  FOR ALL
  TO authenticated
  USING (business_id = (SELECT private.get_my_business_id()))
  WITH CHECK (business_id = (SELECT private.get_my_business_id()));

DROP POLICY IF EXISTS "Authenticated can insert songs" ON public.songs;
CREATE POLICY "Authenticated can insert songs"
  ON public.songs
  FOR INSERT
  TO authenticated
  WITH CHECK (true);

DROP POLICY IF EXISTS "Admin can manage queue" ON public.playlist_queue;
DROP POLICY IF EXISTS "Anyone can view queue" ON public.playlist_queue;

CREATE POLICY "Anyone can view queue"
  ON public.playlist_queue
  FOR SELECT
  TO anon, authenticated
  USING (true);

CREATE POLICY "Admin can insert queue"
  ON public.playlist_queue
  FOR INSERT
  TO authenticated
  WITH CHECK (business_id = (SELECT private.get_my_business_id()));

CREATE POLICY "Admin can update queue"
  ON public.playlist_queue
  FOR UPDATE
  TO authenticated
  USING (business_id = (SELECT private.get_my_business_id()))
  WITH CHECK (business_id = (SELECT private.get_my_business_id()));

CREATE POLICY "Admin can delete queue"
  ON public.playlist_queue
  FOR DELETE
  TO authenticated
  USING (business_id = (SELECT private.get_my_business_id()));

DROP FUNCTION IF EXISTS public.get_my_business_id();

CREATE INDEX IF NOT EXISTS idx_playlist_queue_song_id
  ON public.playlist_queue (song_id);
