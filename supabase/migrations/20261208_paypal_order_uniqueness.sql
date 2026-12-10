-- Do not apply this file to the live Supabase database as part of the checkout change.
-- The payment API stores PayPal ids inside the existing order_details value and uses
-- id = 'order-' || paypal_order_id. Add these columns and unique indexes only after
-- reviewing the current skintic_leads definition, then update the insert to write them.

alter table public.skintic_leads
    add column if not exists paypal_order_id text,
    add column if not exists paypal_capture_id text;

create unique index if not exists skintic_leads_paypal_order_id_key
    on public.skintic_leads (paypal_order_id);

create unique index if not exists skintic_leads_paypal_capture_id_key
    on public.skintic_leads (paypal_capture_id);
