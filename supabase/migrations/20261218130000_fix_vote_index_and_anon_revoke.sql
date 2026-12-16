CREATE INDEX IF NOT EXISTS idx_popular_participation_votes_user_id
  ON public.popular_participation_votes(user_id);

REVOKE EXECUTE ON FUNCTION public.cast_participation_vote(uuid, uuid) FROM anon;
