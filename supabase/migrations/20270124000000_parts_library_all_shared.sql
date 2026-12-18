-- Owner decision 18 Dec 2026: parts are bought off the shelf, so their files are not proprietary. Every part file is in the
-- parts library, including those uploaded before it existed; legal agreements belong to a finished project, not its parts.
update public.project_references set nda = false where nda;
