REVOKE EXECUTE ON FUNCTION public.prevent_history_table_mutation() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.prevent_immutable_history_mutation() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.protect_signed_book_entry_mutation() FROM PUBLIC, anon, authenticated;
