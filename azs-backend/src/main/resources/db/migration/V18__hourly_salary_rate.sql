-- Почасовая ставка зарплаты. Для существующих настроек сохраняем
-- ориентировочную суточную ставку как стартовое значение.
alter table salary_config
    add column if not exists hourly_rate numeric(12,2) not null default 0;

update salary_config
set hourly_rate = rate_full / 24
where hourly_rate = 0
  and rate_full > 0;

alter table salary_config
    add constraint chk_salary_config_hourly_rate_nonneg
    check (hourly_rate >= 0);
