grant usage on schema public to authenticated, service_role;

grant select, insert, update, delete on
  public.user_connections,
  public.emails,
  public.attachments,
  public.invoices,
  public.invoice_line_items,
  public.document_chunks,
  public.conversations,
  public.messages
to authenticated, service_role;

grant execute on function public.match_document_chunks(vector, text, uuid, int)
to authenticated, service_role;
