-- Social Queue v1.9: preserve an owner-selected photo order through later renders.
-- Only change: an exact permutation of pending media becomes curated at revision >=1.
-- Auth, row lock, expected media/Story/revision checks, response, and all other
-- edit behavior retain the live definition audited for this delivery.
-- Apply through Supabase apply_migration as social_photo_order_v1_9.
do $preflight$
begin
  if encode(sha256(convert_to(pg_get_functiondef(
      'public.social_post_media_reviewed(text,text,jsonb,jsonb,bigint,jsonb,jsonb,boolean,timestamptz)'::regprocedure),
      'UTF8')),'hex') <> 'dae807b91842f7384aaa942b17a32d3901a73144d5f4eaf7edec7a4770144e53' then
    raise exception 'reviewed_media_rpc_changed: inspect the current function before applying this patch';
  end if;
end
$preflight$;

CREATE OR REPLACE FUNCTION public.social_post_media_reviewed(p_key text, p_id text, p_expected_media jsonb, p_expected_story jsonb, p_expected_revision bigint, p_media jsonb, p_story jsonb, p_clear_story boolean, p_expected_approved_at timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v social.posts; feed jsonb; story jsonb; owner_reorder boolean := false;
begin
  if p_expected_approved_at is null then perform wg_queue_private.require_key(p_key);
  else perform events.admin_check(p_key); end if;
  select * into v from social.posts where id=p_id for update;
  if not found then raise exception 'not_found'; end if;
  if p_expected_approved_at is null and v.status<>'pending' then raise exception 'pending_only'; end if;
  if p_expected_approved_at is not null and
    (v.status<>'approved' or v.approved_at is distinct from p_expected_approved_at or v.attachment_edit_revision<>0)
    then raise exception 'post_changed'; end if;
  if p_expected_revision is null or p_expected_revision<0 or jsonb_typeof(p_expected_media) is distinct from 'array'
    then raise exception 'snapshot_required'; end if;
  if v.attachment_edit_revision<>p_expected_revision or p_expected_media is distinct from v.media
    or coalesce(p_expected_story,'null'::jsonb) is distinct from coalesce(v.story_media,'null'::jsonb)
    then raise exception 'post_changed'; end if;
  if p_media is not null and jsonb_typeof(p_media)<>'array' then raise exception 'bad_value'; end if;
  if p_media is not null and exists(select from jsonb_array_elements(p_media) x where
    jsonb_typeof(x)<>'object' or nullif(btrim(x->>'path'),'') is null) then raise exception 'bad_value'; end if;
  if p_story is not null and (jsonb_typeof(p_story)<>'object' or nullif(btrim(p_story->>'path'),'') is null or p_clear_story is true)
    then raise exception 'bad_value'; end if;
  feed:=coalesce(p_media,v.media);
  story:=case when p_clear_story is true then null else coalesce(p_story,v.story_media) end;
  if p_expected_approved_at is not null then
    -- Only owner-authorized in-place rendering of already approved, uncurated photos.
    -- No replacement with another source, count/order change or change to Story.
    if story is distinct from v.story_media or jsonb_array_length(feed)=0
      or jsonb_array_length(feed)<>jsonb_array_length(v.media) or p_clear_story is true or exists (
        select from jsonb_array_elements(v.media) with ordinality as current_slot(item,n)
        where nullif(btrim(item->>'source_id'),'') is null
          or (feed->(n::integer-1)->>'source_id') is distinct from (item->>'source_id')
      ) then raise exception 'post_changed'; end if;
  end if;
  -- A deliberate permutation makes the attachment order owner-curated, including
  -- the first reorder at revision zero. source_ids remains the historical ledger.
  -- Compare full JSON objects as a multiset; changing/replacing a photo retains
  -- the existing render behavior and does not masquerade as a reorder.
  owner_reorder := p_expected_approved_at is null
    and feed is distinct from v.media
    and jsonb_array_length(feed)>=2
    and jsonb_array_length(feed)=jsonb_array_length(v.media)
    and (select jsonb_agg(asset order by asset) from jsonb_array_elements(feed) a(asset))
      = (select jsonb_agg(asset order by asset) from jsonb_array_elements(v.media) a(asset));
  if feed is distinct from v.media or story is distinct from v.story_media then
    update social.posts set media=feed, story_media=story,
      attachment_edit_revision=case when attachment_edit_revision>0 or owner_reorder then attachment_edit_revision+1 else 0 end,
      attachment_edit_at=case when attachment_edit_revision>0 or owner_reorder then clock_timestamp() else attachment_edit_at end
      where id=p_id returning * into v;
    perform social.log_run('media','ok',p_id,jsonb_build_object('slides',jsonb_array_length(feed),'story',story is not null));
  end if;
  return to_jsonb(v)||jsonb_build_object('ok',true);
end $function$;
