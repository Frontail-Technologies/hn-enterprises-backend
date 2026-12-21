-- Billing: a third kind of bill, the bills raised to the client (Billing → Client Billing).
ALTER TYPE "bill_type" ADD VALUE IF NOT EXISTS 'client';
