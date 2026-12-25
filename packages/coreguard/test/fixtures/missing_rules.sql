-- Tables as the schema push makes them: no CHECK, no UNIQUE. Migration 117 has to add the rules by name.
CREATE TABLE rental_kit_components (id serial PRIMARY KEY, kit_product_id int, component_product_id int);
CREATE TABLE pos_registers (id serial PRIMARY KEY, tenant_id int, code text, voided_at timestamptz);
CREATE TABLE company_domains (id serial PRIMARY KEY, tenant_id int, domain text, voided_at timestamptz);
-- One old row breaks the first rule, two old rows are the same: the start must still go on.
INSERT INTO rental_kit_components(kit_product_id, component_product_id) VALUES (1, 2), (7, 7);
INSERT INTO company_domains(tenant_id, domain) VALUES (1, 'shop.lk'), (1, 'shop.lk');
