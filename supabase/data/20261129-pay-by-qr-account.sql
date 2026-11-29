-- Owners, 29 Nov (change #64): the account the booking site's QR pays into, from the studio's own Techcombank QR
-- (decoded: Napas BIN 970407, account 4722242606; same account block as the QR the booking site makes).
-- Run after migration 20261129000002_pay_by_qr: staging for the preview, production only once the PR is approved.
-- Managers can change or clear it later under Settings, pay by QR.
begin;
update public.studio_settings set
  pay_bank_bin = '970407',
  pay_bank_name = 'Techcombank',
  pay_account_number = '4722242606',
  pay_account_name = 'HO KINH DOANH THE VILLAGE',
  updated_at = now();
commit;
