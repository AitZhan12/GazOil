-- Создаём цены для активных колонок, если их нет.
-- Значения копируются из цены первой колонки станции.
insert into fuel_price (station_id, pump_number, discount_price, base_price, updated_at)
select s.id,
       active.pump_number,
       base.discount_price,
       base.base_price,
       base.updated_at
from station s
cross join lateral (
    select trim(value)::smallint as pump_number
    from unnest(string_to_array(s.active_pump_numbers, ',')) as pump_values(value)
    where trim(value) <> ''
) active
join fuel_price base
  on base.station_id = s.id
 and base.pump_number = 1
where not exists (
    select 1
    from fuel_price existing
    where existing.station_id = s.id
      and existing.pump_number = active.pump_number
);
