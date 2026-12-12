-- Supabase Storage bucket for admin-editor story images (lib/admin/images.ts,
-- BUCKET = 'news-images'). The Nov 2026 code move to Storage assumed this
-- bucket exists; it was never created, so every admin Attach failed with
-- "Bucket not found". Public bucket (images are served by public URL);
-- writes restricted to signed-in editors (authenticated role — the server
-- action runs requireEditor() before uploading with the user's JWT).
INSERT INTO storage.buckets (id, name, public)
VALUES ('news-images', 'news-images', true)
ON CONFLICT (id) DO UPDATE SET public = true;

DROP POLICY IF EXISTS "news-images public read" ON storage.objects;
CREATE POLICY "news-images public read"
  ON storage.objects FOR SELECT TO public
  USING (bucket_id = 'news-images');

DROP POLICY IF EXISTS "news-images editor insert" ON storage.objects;
CREATE POLICY "news-images editor insert"
  ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'news-images');

-- Upsert (replace image / derivatives) needs UPDATE on existing objects.
DROP POLICY IF EXISTS "news-images editor update" ON storage.objects;
CREATE POLICY "news-images editor update"
  ON storage.objects FOR UPDATE TO authenticated
  USING (bucket_id = 'news-images')
  WITH CHECK (bucket_id = 'news-images');
