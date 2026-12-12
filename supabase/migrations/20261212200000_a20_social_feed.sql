-- A20: "What people are posting" - public social media posts about flooding in the four
-- provinces, on the home screen (owner, 12 Dec 2026).
--
-- The owner chose the free version: no paid API and nothing that breaks a platform's terms.
--   * Admins paste the link of a public post (YouTube, Facebook, TikTok, X, Instagram) with a
--     one-line summary they write themselves. Jaga never copies, re-hosts or embeds the footage:
--     the card is the summary and a link to the original.
--   * Once an hour the database asks YouTube's Data API (free key, quota 10,000 units a day) for
--     new videos about flooding in the four provinces. What it finds waits as `pending`.
--   * **Nothing reaches the home screen until an admin approves it** (safety rule 6: the public
--     sees only moderated data). The video's own title is never shown to the public; the card
--     carries the admin's summary, so a misleading title or an old clip re-posted as new stops
--     at the review.
--   * It is never an alert, carries no level and no alert colour, and can raise nothing
--     (safety rule 2).
--
-- The YouTube key lives in its own table that no browser role can read (like push_gate), set
-- from the laptop with `npm run social:youtube-key`. Without a key the hourly job does nothing
-- and the admin-pasted links still work.
--
-- Kept lean (the owner wants Supabase small): approved posts leave the feed after `show_days`
-- (7) and are deleted after `keep_days` (30); pending and rejected rows go after 14 days. The
-- rejected ones are kept that long only so the next search does not offer them again.

insert into public.system_settings (key, value, note) values
  ('social_feed',
   jsonb_build_object(
     'youtube_url', 'https://www.googleapis.com/youtube/v3/search',
     -- One request costs 100 units: two queries an hour is 4,800 of the 10,000 a day.
     -- The `|` is YouTube's OR.
     'queries', jsonb_build_array(
       'น้ำท่วม (ปัตตานี|ยะลา|นราธิวาส|สงขลา|หาดใหญ่)',
       '(flood|banjir) (Pattani|Yala|Narathiwat|Songkhla|"Hat Yai")'),
     'lookback_hours', 48,
     'max_results', 25,
     'timeout_s', 20,
     'show_days', 7,
     'keep_days', 30),
   'Social flood feed (A20): the hourly YouTube search and how long posts are shown and kept. Nothing found is shown before an admin approves it.')
  on conflict (key) do nothing;

-------------------------------------------------------------------------------
-- The key. One row, readable by nobody but the database's own functions.
-------------------------------------------------------------------------------
create table public.social_feed_key (
  id boolean primary key default true check (id),
  youtube_key text not null check (length(youtube_key) between 20 and 100),
  updated_at timestamptz not null default now()
);
alter table public.social_feed_key enable row level security;
revoke all on public.social_feed_key from public, anon, authenticated;

-------------------------------------------------------------------------------
-- The posts.
-------------------------------------------------------------------------------
create table public.social_posts (
  id uuid primary key default gen_random_uuid(),
  hazard_type public.hazard_type not null default 'flood',
  platform text not null check (platform in ('youtube', 'facebook', 'tiktok', 'x', 'instagram')),
  url text not null unique check (url ~ '^https://' and length(url) <= 500),
  -- The platform's own id where there is one (the YouTube video id), so a search never adds the
  -- same video twice under a second address.
  external_id text,
  -- The public channel or page that posted it, as the platform names it (attribution).
  author text check (author is null or length(author) <= 200),
  -- The platform's own title and text, as found. Untrusted: shown to admins only, as plain text.
  title text check (title is null or length(title) <= 500),
  description text check (description is null or length(description) <= 2000),
  -- Which of the four provinces it is about: DOPA codes 90 Songkhla, 94 Pattani, 95 Yala,
  -- 96 Narathiwat.
  provinces text[] not null default '{}'
    check (provinces <@ array['90', '94', '95', '96']::text[]),
  -- What the public reads, written by an admin: Thai required once approved, as announcements.
  summary jsonb,
  posted_at timestamptz,
  found_at timestamptz not null default now(),
  source text not null check (source in ('youtube_search', 'admin')),
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  added_by uuid references public.profiles (user_id) on delete set null,
  reviewed_by uuid references public.profiles (user_id) on delete set null,
  reviewed_at timestamptz,
  check (status <> 'approved'
         or (btrim(coalesce(summary ->> 'th', '')) <> '' and cardinality(provinces) > 0))
);
create unique index social_posts_external_idx on public.social_posts (platform, external_id)
  where external_id is not null;
create index social_posts_feed_idx on public.social_posts (posted_at desc)
  where status = 'approved';
create index social_posts_queue_idx on public.social_posts (found_at desc)
  where status = 'pending';

alter table public.social_posts enable row level security;
-- Admins read everything. The public reads only through public_social_feed(), which hands out
-- approved posts and none of the review columns.
create policy "social_posts: admins read" on public.social_posts
  for select to authenticated using (public.is_admin());
revoke insert, update, delete, truncate on public.social_posts from anon, authenticated;

-------------------------------------------------------------------------------
-- Which platform a link belongs to; null for anything else (no other site is accepted, so the
-- feed can never be used to send people to an arbitrary page).
-------------------------------------------------------------------------------
create function public.social_platform(p_url text) returns text
language sql immutable set search_path = '' as $$
  select case
    when h ~ '(^|\.)(youtube\.com|youtu\.be)$' then 'youtube'
    when h ~ '(^|\.)(facebook\.com|fb\.watch|fb\.com)$' then 'facebook'
    when h ~ '(^|\.)tiktok\.com$' then 'tiktok'
    when h ~ '(^|\.)(x\.com|twitter\.com)$' then 'x'
    when h ~ '(^|\.)instagram\.com$' then 'instagram'
  end
  from (select lower(substring(p_url from '^https://([^/?#:@]+)(?:[/?#]|$)')) as h) u
$$;

-- The provinces a piece of text names, by their Thai, English and Malay names and the towns
-- people name instead (Hat Yai, Betong, Sungai Kolok, Tak Bai). A guess for the review to
-- correct, never shown as fact.
create function public.social_provinces_in(p_text text) returns text[]
language sql immutable set search_path = '' as $$
  select coalesce(array_agg(code order by code), '{}')
  from (values
    ('90', '(สงขลา|หาดใหญ่|songkhla|hat ?yai|singgora)'),
    ('94', '(ปัตตานี|pattani|patani)'),
    ('95', '(ยะลา|เบตง|\myala\M|betong)'),
    ('96', '(นราธิวาส|สุไหงโก-?ลก|ตากใบ|narathiwat|menara|sungai ?kolok|tak ?bai)')
  ) p(code, pattern)
  where lower(coalesce(p_text, '')) ~ pattern
$$;

-- Whether a piece of text is about flooding at all.
create function public.social_is_flood(p_text text) returns boolean
language sql immutable set search_path = '' as $$
  select lower(coalesce(p_text, '')) ~ '(น้ำท่วม|ท่วม|น้ำป่า|น้ำหลาก|อุทกภัย|flood|banjir|\mbah\M)'
$$;

-------------------------------------------------------------------------------
-- The hourly YouTube search.
-------------------------------------------------------------------------------
create table public.social_feed_log (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  ok boolean not null,
  http_status integer,
  found integer,
  added integer,
  error text
);
alter table public.social_feed_log enable row level security;
create policy "social_feed_log: admins read" on public.social_feed_log for select to authenticated
  using (public.is_admin());
revoke insert, update, delete, truncate on public.social_feed_log from anon, authenticated;

create function public.social_youtube_fetch() returns integer
language plpgsql security definer set search_path = '' as $$
declare
  v_set jsonb := coalesce((select s.value from public.system_settings s where s.key = 'social_feed'),
                          '{}'::jsonb);
  v_key text := (select k.youtube_key from public.social_feed_key k limit 1);
  v_url text := v_set ->> 'youtube_url';
  v_after text := to_char(
    (now() - make_interval(hours => coalesce((v_set ->> 'lookback_hours')::integer, 48)))
      at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"');
  v_max text := least(coalesce((v_set ->> 'max_results')::integer, 25), 50)::text;
  v_query text;
  v_answer extensions.http_response;
  v_status integer;
  v_found integer := 0;
  v_added integer := 0;
  v_n integer;
  v_m integer;
  v_failed text;
begin
  -- Retention runs whether or not there is a key, so pasted links are tidied too.
  delete from public.social_posts
   where (status = 'approved'
          and coalesce(posted_at, found_at) < now() - make_interval(days =>
                coalesce((v_set ->> 'keep_days')::integer, 30)))
      or (status <> 'approved' and found_at < now() - interval '14 days');
  delete from public.social_feed_log where at < now() - interval '14 days';

  if v_key is null or v_url is null then
    return 0;
  end if;
  perform extensions.http_set_curlopt('CURLOPT_TIMEOUT', coalesce(v_set ->> 'timeout_s', '20'));

  for v_query in select jsonb_array_elements_text(coalesce(v_set -> 'queries', '[]'::jsonb)) loop
    begin
      select * into v_answer from extensions.http_get(
        v_url || '?part=snippet&type=video&order=date&regionCode=TH'
              || '&maxResults=' || v_max
              || '&publishedAfter=' || v_after
              || '&q=' || extensions.urlencode(v_query)
              || '&key=' || extensions.urlencode(v_key));
      v_status := v_answer.status;
      if v_answer.status <> 200 then
        -- The answer may quote the request; only the status is kept, never the key.
        v_failed := coalesce(v_failed || '; ', '') || 'http ' || v_answer.status;
        continue;
      end if;
      with items as (
        select i #>> '{id,videoId}' as video,
               -- YouTube sends titles HTML-escaped.
               replace(replace(replace(replace(replace(i #>> '{snippet,title}',
                 '&quot;', '"'), '&#39;', ''''), '&lt;', '<'), '&gt;', '>'), '&amp;', '&') as title,
               i #>> '{snippet,description}' as description,
               i #>> '{snippet,channelTitle}' as author,
               (i #>> '{snippet,publishedAt}')::timestamptz as posted_at
          from jsonb_array_elements(coalesce(v_answer.content::jsonb -> 'items', '[]'::jsonb)) i
         where i #>> '{id,videoId}' ~ '^[A-Za-z0-9_-]{6,20}$'
      ), kept as (
        -- About flooding, and about one of the four provinces, by its own words.
        select *, public.social_provinces_in(title || ' ' || coalesce(description, '')) as provinces
          from items
         where public.social_is_flood(title || ' ' || coalesce(description, ''))
      ), added as (
        insert into public.social_posts
          (platform, url, external_id, author, title, description, provinces, posted_at, source)
        select 'youtube', 'https://www.youtube.com/watch?v=' || video, video,
               left(author, 200), left(title, 500), left(description, 2000), provinces,
               least(posted_at, now()), 'youtube_search'
          from kept
         where cardinality(provinces) > 0
        on conflict do nothing
        returning 1
      )
      select (select count(*) from items), (select count(*) from added) into v_n, v_m;
      v_found := v_found + coalesce(v_n, 0);
      v_added := v_added + coalesce(v_m, 0);
    exception when others then
      v_failed := coalesce(v_failed || '; ', '') || left(sqlerrm, 160);
    end;
  end loop;

  insert into public.social_feed_log (ok, http_status, found, added, error)
    values (v_failed is null, v_status, v_found, v_added, v_failed);
  return v_added;
end;
$$;
revoke all on function public.social_youtube_fetch() from public, anon, authenticated;

select cron.schedule('jaga-social-youtube', '17 * * * *', 'select public.social_youtube_fetch()');

-------------------------------------------------------------------------------
-- Admins: paste a link, and review.
-------------------------------------------------------------------------------
create function public.admin_social_add(
  p_url text,
  p_summary jsonb,
  p_provinces text[],
  p_author text default null,
  p_posted_at timestamptz default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_platform text := public.social_platform(btrim(p_url));
  v_id uuid;
begin
  perform public.admin_only();
  if v_platform is null then
    raise exception 'Only a public YouTube, Facebook, TikTok, X or Instagram link'
      using errcode = 'check_violation';
  end if;
  insert into public.social_posts
    (platform, url, author, provinces, summary, posted_at, source, status,
     added_by, reviewed_by, reviewed_at)
  values (v_platform, btrim(p_url), nullif(btrim(coalesce(p_author, '')), ''),
          coalesce(p_provinces, '{}'), p_summary, least(coalesce(p_posted_at, now()), now()),
          'admin', 'approved', (select auth.uid()), (select auth.uid()), now())
  returning id into v_id;
  perform public.log_access('social_post_added', 'social_posts', v_id::text,
    jsonb_build_object('platform', v_platform));
  return v_id;
end $$;
revoke execute on function public.admin_social_add(text, jsonb, text[], text, timestamptz)
  from public, anon;
grant execute on function public.admin_social_add(text, jsonb, text[], text, timestamptz)
  to authenticated;

create function public.admin_social_review(
  p_id uuid,
  p_status text,
  p_summary jsonb default null,
  p_provinces text[] default null
) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform public.admin_only();
  if p_status not in ('approved', 'rejected', 'pending') then
    raise exception 'Unknown status' using errcode = 'check_violation';
  end if;
  update public.social_posts
     set status = p_status,
         summary = coalesce(p_summary, summary),
         provinces = coalesce(p_provinces, provinces),
         reviewed_by = (select auth.uid()),
         reviewed_at = now()
   where id = p_id;
  if not found then
    raise exception 'No such post' using errcode = 'no_data_found';
  end if;
  perform public.log_access('social_post_' || p_status, 'social_posts', p_id::text, '{}');
end $$;
revoke execute on function public.admin_social_review(uuid, text, jsonb, text[]) from public, anon;
grant execute on function public.admin_social_review(uuid, text, jsonb, text[]) to authenticated;

-- Whether the hourly search can run at all, and how it last went: for the admin page, which must
-- be able to say "the search is not running" rather than draw an empty queue. The key itself is
-- never handed out - only whether there is one.
create function public.admin_social_state()
returns table (key_set boolean, last_at timestamptz, last_ok boolean, last_added integer,
               last_error text)
language sql security definer set search_path = '' as $$
  select exists (select 1 from public.social_feed_key),
         l.at, l.ok, l.added, l.error
    from (select * from public.social_feed_log order by at desc limit 1) l
   right join (select 1) one on true
   where public.is_admin()
$$;
revoke execute on function public.admin_social_state() from public, anon;
grant execute on function public.admin_social_state() to authenticated;

-------------------------------------------------------------------------------
-- The public feed: approved posts of the last `show_days`, newest first. No review columns, no
-- raw title, no one's account.
-------------------------------------------------------------------------------
create function public.public_social_feed()
returns table (
  id uuid,
  hazard_type public.hazard_type,
  platform text,
  url text,
  author text,
  summary jsonb,
  provinces text[],
  posted_at timestamptz
)
language sql stable security definer set search_path = '' as $$
  select p.id, p.hazard_type, p.platform, p.url, p.author, p.summary, p.provinces,
         coalesce(p.posted_at, p.found_at)
    from public.social_posts p
   where p.status = 'approved'
     and coalesce(p.posted_at, p.found_at) >= now() - make_interval(days => coalesce(
           (select (s.value ->> 'show_days')::integer
              from public.system_settings s where s.key = 'social_feed'), 7))
   order by coalesce(p.posted_at, p.found_at) desc
   limit 60
$$;
grant execute on function public.public_social_feed() to anon, authenticated;
