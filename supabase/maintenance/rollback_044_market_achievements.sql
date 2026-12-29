-- Undo 044. The recorded prediction changes are deleted with the table.
begin;
drop function public.lo_achievements(uuid);
drop function public.lo_market_weekends();
drop trigger lo_log_prediction on public.predictions;
drop function public.lo_log_prediction();
drop table public.prediction_history;
notify pgrst, 'reload schema';
commit;
