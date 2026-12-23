-- Почасовая ставка задаётся отдельно для каждого оператора.
alter table operator
    add column if not exists hourly_rate numeric(12,2) not null default 0;

-- Переносим ранее заданную общую ставку как стартовое значение для операторов.
update operator op
set hourly_rate = sc.hourly_rate
from salary_config sc
where sc.station_id = op.station_id
  and op.hourly_rate = 0
  and sc.hourly_rate > 0;

alter table operator
    add constraint chk_operator_hourly_rate_nonneg
    check (hourly_rate >= 0);
