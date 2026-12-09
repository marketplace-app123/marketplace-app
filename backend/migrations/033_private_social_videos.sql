begin;

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values ('listing-promo-videos','listing-promo-videos',false,52428800,array['video/mp4']);

commit;
