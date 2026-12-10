-- Pool Practice App — Private Storage Bucket & Visibility-Matched Storage RLS
-- Migration 0002: Reference images follow the exact same visibility as their parent drill.
-- Object path convention: {owner_uid}/{drill_uuid}/{image_id}.jpg
-- Licence: GPL-3.0

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'drill-images',
  'drill-images',
  false, -- NEVER public on the open internet
  2097152, -- 2 MB max per compressed image
  array['image/jpeg', 'image/png', 'image/webp']
)
on conflict (id) do update set
  public = false,
  file_size_limit = 2097152,
  allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp'];

-- Read image: only active club members who can see the parent drill
create policy "drill_images_select_matching_drill" on storage.objects
  for select using (
    bucket_id = 'drill-images'
    and public.is_active_club_member()
    and exists (
      select 1
      from public.drills d
      where d.id::text = (storage.foldername(name))[2]
        and (
          d.owner_id = auth.uid()
          or d.visibility = 'public'
          or public.is_club_admin()
        )
    )
  );

-- Upload image: only active club member into their own folder for a drill they own
create policy "drill_images_insert_owner_only" on storage.objects
  for insert with check (
    bucket_id = 'drill-images'
    and public.is_active_club_member()
    and (storage.foldername(name))[1] = auth.uid()::text
    and exists (
      select 1
      from public.drills d
      where d.id::text = (storage.foldername(name))[2]
        and d.owner_id = auth.uid()
    )
  );

-- Delete image: only owner or club admin
create policy "drill_images_delete_owner_or_admin" on storage.objects
  for delete using (
    bucket_id = 'drill-images'
    and public.is_active_club_member()
    and (
      (storage.foldername(name))[1] = auth.uid()::text
      or public.is_club_admin()
    )
  );
