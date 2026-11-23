-- Demo-Ausgangslage für die lokale Testumgebung. Erfundene Fonds und Firmen.
--
-- Bewusst ohne Erhebungen und ohne Werte: die startet man selbst über
-- „Neue Erhebung starten". Zurücksetzen auf diesen Stand: bash local-demo/setup.sh
\set ON_ERROR_STOP on
begin;

-- Zwei Manager (GP): A verwaltet Fund I und II, B verwaltet Fund III und IV.
insert into int_esg.org_units(kind,name,slug,country_code) values
 ('manager','Demo Manager A GmbH','demo-manager-a','DE'),
 ('manager','Demo Manager B GmbH','demo-manager-b','DE');

insert into int_esg.org_units(kind,name,slug,country_code,manager_id)
select 'fund', x.n, x.s, 'DE', m.id
  from (values ('VC Fund I','vc-fund-1','demo-manager-a'),
               ('VC Fund II','vc-fund-2','demo-manager-a'),
               ('VC Fund III','vc-fund-3','demo-manager-b'),
               ('VC Fund IV','vc-fund-4','demo-manager-b')) x(n,s,m)
  join int_esg.org_units m on m.slug = x.m;

-- Kennung (Schritt 3): A und B mit EUID, C bewusst ohne → Badge „Kennung fehlt".
insert into int_esg.org_units(kind,name,slug,country_code,sector_nace,pc_tier,id_system,id_number) values
 ('company','PortCo A','portco-a','DE','C.27.11','full','EUID','DEK1101R.HRB100001'),
 ('company','PortCo B','portco-b','DE','K.62.10','intermediate','EUID','DEK1101R.HRB100002'),
 ('company','PortCo C','portco-c','AT','C.26.11','minimum',null,null);

-- Beteiligungen: PortCo A hat drei Fonds als Gesellschafter.
insert into int_esg.fund_holdings(fund_id,company_id,ownership_pct,held_since)
 select f.id,c.id,x.pct,x.since::date from (values
  ('vc-fund-1','portco-a',12.0,'2021-03-01'),
  ('vc-fund-2','portco-a', 8.5,'2022-06-15'),
  ('vc-fund-3','portco-a', 5.0,'2024-01-15'),
  ('vc-fund-2','portco-b',10.0,'2023-09-01'),
  ('vc-fund-4','portco-b', 6.0,'2025-02-01'),
  ('vc-fund-3','portco-c', 9.0,'2023-04-01'),
  ('vc-fund-4','portco-c',11.0,'2024-11-01')) x(f,c,pct,since)
 join int_esg.org_units f on f.slug=x.f join int_esg.org_units c on c.slug=x.c;

insert into int_esg.reporting_periods(label,period_type,starts_on,ends_on) values
 ('FY2025','year','2025-01-01','2025-12-31');
-- Perioden je Mandant (2026-10-09): beide Demo-Manager führen FY2025 in ihrer Liste.
insert into int_esg.tenant_periods(tenant_id,period_id,label)
select m.id, p.id, p.label from int_esg.org_units m cross join int_esg.reporting_periods p
 where m.kind='manager' on conflict do nothing;

create temp table demo_user as select id from auth.users where email='demo@example.com';
-- SFDR-PAI-Zusatzindikatoren, die Manager B standardmäßig abfragt (beide über Invest Europe beantwortet).
update int_esg.org_units set pai_defaults = '{T2.4,T3.9}' where slug='demo-manager-b';
-- Mandant des Demo-Admins: Demo Manager B (Fund III/IV). Manager A (Fund I/II) bekommt
-- per add-user.sh einen eigenen Admin — PortCo A und B sind dann gemeinsame Firmen
-- beider VCs (Mandanten-Umbau 2026-10-08).
update iam.user_app_access a set scope_id = (select id from int_esg.org_units where slug='demo-manager-b')
  from demo_user u where a.user_id = u.id and a.app_key = 'esg';
update int_esg.users set tenant_id = (select id from int_esg.org_units where slug='demo-manager-b')
  where id in (select id from demo_user);

-- VC Fund III: eigene Zusatz-KPIs, die Invest Europe nicht abdeckt
insert into int_esg.frameworks(key,name,version,owner_org_unit_id)
select 'vc_fund_3_extra','VC Fund III — additional KPIs','2025',id from int_esg.org_units where slug='vc-fund-3';
-- Englisch mit Definition und „How to answer“ wie bei Invest Europe (2026-10-09).
create temp table demo_kpis(n int, key text, name text, definition text, how_to text, cat text, vt text, unit text) on commit drop;
insert into demo_kpis values
  (1,'vc_fund_3_extra_1_renewable_share','Share of renewable energy in electricity consumption',
   'Share of electricity from renewable sources in the company''s total electricity consumption in the financial year.',
   'Include electricity covered by guarantees of origin or PPAs; name the source in the comment.','environment','number','%'),
  (2,'vc_fund_3_extra_2_esg_training','Number of employees who completed ESG training',
   'Number of employees who completed an ESG or sustainability training during the financial year.',
   'Count each person once, regardless of the number of trainings.','social','number','count'),
  (3,'vc_fund_3_extra_3_esg_board','ESG responsibility named on the advisory board',
   'Is there a named person on the advisory or supervisory board who is responsible for ESG topics?',
   'Answer Yes only if the responsibility is formally assigned, e.g. in the rules of procedure.','governance','boolean',null);
insert into int_esg.metrics(key,name,description,category,value_type,unit,aggregation,is_custom,owner_org_unit_id,created_by)
select x.key,x.name,x.definition,x.cat::int_esg.esg_category,x.vt::int_esg.value_type,x.unit,'none',true,f.id,u.id
from demo_kpis x
cross join (select id from int_esg.org_units where slug='vc-fund-3') f cross join demo_user u;
insert into int_esg.framework_datapoints(framework_id,code,label,guidance,help,section_path,value_type,unit,is_required,sort_order)
select fw.id,'Z'||x.n,m.name,null,jsonb_build_object('definition',x.definition,'guidance',x.how_to,'links','[]'::jsonb),
       array['Additional KPIs'],m.value_type,m.unit,true,x.n
from demo_kpis x
join int_esg.metrics m on m.key=x.key
cross join (select id from int_esg.frameworks where key='vc_fund_3_extra') fw;
insert into int_esg.metric_datapoint_map(metric_id,datapoint_id)
select m.id,d.id from int_esg.framework_datapoints d
join int_esg.frameworks fw on fw.id=d.framework_id and fw.key='vc_fund_3_extra'
join int_esg.metrics m on m.name=d.label and m.owner_org_unit_id=fw.owner_org_unit_id;

commit;
