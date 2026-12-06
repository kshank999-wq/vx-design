-- What happens if the owner picks each choice of a question: one plain sentence per option, in the same order as
-- options (what changes in the product, and any effect on cost or time). Written with the question by the step summary;
-- for older questions, "Explain the choices" fills it in. Only these sentences can be set this way, and only on an open
-- question, by someone who may answer it.
alter table public.project_questions add column option_effects text[] not null default '{}';

create function public.set_question_option_effects(p_question uuid, p_effects text[]) returns void
language plpgsql security definer set search_path = '' as $$
declare q public.project_questions;
begin
  select * into q from public.project_questions where id = p_question for update;
  if q.id is null or not public.has_project_role(q.project_id, '{owner,engineer,reviewer,client}') then
    raise exception 'question not found or not permitted' using errcode = '42501';
  end if;
  if q.status <> 'open' then raise exception 'question already answered'; end if;
  if coalesce(array_length(p_effects, 1), 0) > 4 or exists (select 1 from unnest(p_effects) e where length(e) > 400) then
    raise exception 'too many or too long';
  end if;
  update public.project_questions set option_effects = p_effects where id = q.id;
end;
$$;
revoke all on function public.set_question_option_effects(uuid, text[]) from public, anon;
grant execute on function public.set_question_option_effects(uuid, text[]) to authenticated;
