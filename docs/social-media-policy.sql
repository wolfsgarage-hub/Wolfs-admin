-- Social Queue v1.8.0: one original picture per post.
-- Apply with the Supabase apply_migration tool as social_media_unique_photos_v1.
-- No rows, publishing switches, existing RPCs, or access policies are changed here.

create or replace function social.media_policy_path(p_value text)
returns text
language plpgsql immutable parallel safe
set search_path = ''
as $$
declare value text;
begin
  value := regexp_replace(replace(btrim(coalesce(p_value,''), E' \t\n\r\f\v'), E'\\', '/'), '[?#].*$', '');
  value := regexp_replace(value,
    '^https?://pcqoivjzcokgdtlvoona[.]supabase[.]co/storage/v1/(object/(public|sign)|render/image/(public|sign))/social-media/', '', 'i');
  if value !~* '^[a-z][a-z0-9+.-]*://' then
    value := regexp_replace(value, '^([.]/|/)+', '');
  end if;
  return nullif(value,'');
end;
$$;

create or replace function social.media_policy_identity(p_asset jsonb)
returns jsonb
language sql immutable parallel safe
set search_path = ''
as $$
  select jsonb_strip_nulls(jsonb_build_object(
    'source_id', case when jsonb_typeof(p_asset->'source_id')='string'
      then nullif(replace(btrim(p_asset->>'source_id', E' \t\n\r\f\v'), E'\\','/'),'') end,
    'source_sha256', case when jsonb_typeof(p_asset->'source_sha256')='string'
      then nullif(lower(btrim(p_asset->>'source_sha256', E' \t\n\r\f\v')),'') end,
    'path', case when jsonb_typeof(p_asset->'path')='string'
      then social.media_policy_path(p_asset->>'path') end,
    'sha256', case when jsonb_typeof(p_asset->'sha256')='string'
      then nullif(lower(btrim(p_asset->>'sha256', E' \t\n\r\f\v')),'') end
  ));
$$;

create or replace function social.media_policy_report(p_post jsonb)
returns jsonb
language plpgsql immutable parallel safe
set search_path = ''
as $$
declare
  feed jsonb := coalesce(p_post->'media','[]'::jsonb);
  story jsonb := p_post->'story_media';
  items jsonb; item jsonb; identity jsonb; first_identity jsonb; other_identity jsonb;
  seen jsonb := '{}'::jsonb;
  identities jsonb := '[]'::jsonb;
  duplicates jsonb := '[]'::jsonb;
  unverified jsonb := '[]'::jsonb;
  feed_count integer; item_count integer; i integer; j integer;
  field text; key text; matched boolean; comparable boolean;
begin
  if jsonb_typeof(feed) is distinct from 'array'
      or (story is not null and jsonb_typeof(story) not in ('object','null')) then
    return jsonb_build_object('ok',false,'code','invalid_post_media');
  end if;
  feed_count := jsonb_array_length(feed);
  items := feed;
  if jsonb_typeof(story)='object' then items := items || jsonb_build_array(story); end if;
  item_count := jsonb_array_length(items);
  for i in 0..item_count-1 loop
    item := items->i;
    if jsonb_typeof(item) is distinct from 'object' then
      return jsonb_build_object('ok',false,'code','invalid_post_media');
    end if;
    identity := social.media_policy_identity(item);
    -- Untouched builder output has a proven first-photo Story convention.
    -- After removal/replacement, never infer an old Story from the new first slide.
    if i=feed_count and feed_count>0 and not(identity ? 'source_id') and not(identity ? 'source_sha256')
        and p_post->>'created_by'='builder'
        and coalesce((p_post->>'attachment_edit_revision')::bigint,0)=0
        and identity->>'path'='posts/'||(p_post->>'id')||'/story.jpg' then
      first_identity := social.media_policy_identity(feed->0);
      if first_identity ? 'source_id' then
        identity := identity || jsonb_build_object('source_id',first_identity->>'source_id');
        if not(identity ? 'source_sha256') and first_identity ? 'source_sha256' then
          identity := identity || jsonb_build_object('source_sha256',first_identity->>'source_sha256');
        end if;
      end if;
    end if;
    matched := false;
    foreach field in array array['source_id','source_sha256','path','sha256'] loop
      if identity ? field then
        key := field||':'||(identity->>field);
        if not matched and seen ? key then
          duplicates := duplicates || jsonb_build_array(jsonb_build_object(
            'first',(seen->>key)::integer,'duplicate',i,'reason',field));
          matched := true;
        end if;
        if not(seen ? key) then seen := seen || jsonb_build_object(key,i); end if;
      end if;
    end loop;
    if i>0 and not matched then
      comparable := true;
      for j in 0..i-1 loop
        other_identity := identities->j;
        if not ((identity ? 'source_id' and other_identity ? 'source_id')
            or (identity ? 'source_sha256' and other_identity ? 'source_sha256')) then
          comparable := false;
        end if;
      end loop;
      if not comparable then
        unverified := unverified || jsonb_build_array(jsonb_build_object('item',i,'reason','media_source_missing'));
      end if;
    end if;
    identities := identities || jsonb_build_array(identity);
  end loop;
  return jsonb_build_object(
    'ok',jsonb_array_length(duplicates)=0 and jsonb_array_length(unverified)=0,
    'code',case when jsonb_array_length(duplicates)>0 then 'duplicate_post_media'
                when jsonb_array_length(unverified)>0 then 'media_source_required' else null end,
    'duplicates',duplicates,'unverified',unverified);
end;
$$;

create or replace function social.guard_unique_post_media()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  report jsonb; old_count integer; new_count integer; old_slot integer := 0;
  item jsonb; removal boolean := false;
begin
  -- Caption/tags/pinning edits do not strand a legacy draft awaiting cleanup.
  if tg_op='UPDATE' then
    if new.media is not distinct from old.media
        and new.story_media is not distinct from old.story_media
        and new.id is not distinct from old.id
        and new.created_by is not distinct from old.created_by
        and (new.status is not distinct from old.status or new.status not in ('approved','publishing','published')) then
      return new;
    end if;
  end if;
  report := social.media_policy_report(to_jsonb(new));
  if (report->>'ok')::boolean then return new; end if;
  -- A genuine removal may leave another legacy issue to fix. It cannot insert,
  -- reorder, replace, or relabel media, or move the post toward publishing.
  if tg_op='UPDATE' and new.status=old.status and new.status in ('pending','failed')
      and new.id=old.id and new.created_by=old.created_by
      and jsonb_typeof(new.media)='array' and jsonb_typeof(old.media)='array'
      and (new.story_media is null or new.story_media is not distinct from old.story_media) then
    old_count := jsonb_array_length(old.media);
    new_count := jsonb_array_length(new.media);
    removal := new_count + case when new.story_media is null then 0 else 1 end
             < old_count + case when old.story_media is null then 0 else 1 end;
    if removal then
      for item in select value from jsonb_array_elements(new.media) loop
        while old_slot<old_count and old.media->old_slot is distinct from item loop
          old_slot := old_slot+1;
        end loop;
        if old_slot>=old_count then removal := false; exit; end if;
        old_slot := old_slot+1;
      end loop;
    end if;
    if removal then return new; end if;
  end if;
  raise exception using errcode='23514', message=report->>'code', detail=report::text;
end;
$$;

-- The guard applies to every write path, including legacy RPCs, builders, direct
-- service-role updates, manual approval, and the publishing claim transition.
create trigger guard_unique_post_media
before insert or update of media, story_media, status, id, created_by on social.posts
for each row execute function social.guard_unique_post_media();

revoke all on function social.media_policy_path(text) from public,anon,authenticated;
revoke all on function social.media_policy_identity(jsonb) from public,anon,authenticated;
revoke all on function social.media_policy_report(jsonb) from public,anon,authenticated;
revoke all on function social.guard_unique_post_media() from public,anon,authenticated;
grant execute on function social.media_policy_path(text) to service_role;
grant execute on function social.media_policy_identity(jsonb) to service_role;
grant execute on function social.media_policy_report(jsonb) to service_role;
grant execute on function social.guard_unique_post_media() to service_role;
