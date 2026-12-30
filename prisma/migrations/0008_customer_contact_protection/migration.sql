-- Kontaktní osoby se z aplikace nemažou fyzicky.
-- Případná archivace/oprava musí být explicitní doménový workflow s auditem.
REVOKE DELETE ON customer_contacts FROM remeslo_app;
