-- Private profile photos for authenticated Student and Teacher portal users.
-- Each user has one fixed object key: <auth-user-uuid>/avatar.jpg.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('portal-profile-photos', 'portal-profile-photos', false, 1048576, array['image/jpeg'])
on conflict (id) do update
set public = false,
    file_size_limit = 1048576,
    allowed_mime_types = array['image/jpeg'];

drop policy if exists "Portal users manage their own profile photo" on storage.objects;
create policy "Portal users manage their own profile photo"
on storage.objects
for all
to authenticated
using (
  bucket_id = 'portal-profile-photos'
  and (storage.foldername(name))[1] = (select auth.uid()::text)
  and storage.filename(name) = 'avatar.jpg'
)
with check (
  bucket_id = 'portal-profile-photos'
  and (storage.foldername(name))[1] = (select auth.uid()::text)
  and storage.filename(name) = 'avatar.jpg'
);
