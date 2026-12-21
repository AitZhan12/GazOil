-- Передача права на следующую смену между операторами.
create table if not exists shift_handoff (
    id                  bigserial primary key,
    station_id          bigint not null references station(id),
    from_operator_id    bigint not null references operator(id),
    to_operator_id      bigint not null references operator(id),
    previous_shift_id   bigint not null references shift(id),
    status              varchar(16) not null default 'WAITING',
    created_at          timestamptz not null default now(),
    completed_at        timestamptz,
    cancelled_at        timestamptz,
    constraint chk_shift_handoff_status check (status in ('WAITING', 'COMPLETED', 'CANCELLED')),
    constraint chk_shift_handoff_operators check (from_operator_id <> to_operator_id)
);

create unique index if not exists uq_shift_handoff_waiting_station
    on shift_handoff (station_id) where status = 'WAITING';

create index if not exists idx_shift_handoff_to_operator
    on shift_handoff (station_id, to_operator_id, status);

-- Номера колонок хранятся явно: для ГНП работают 1 и 3, колонка 2 в ремонте.
alter table station
    add column if not exists active_pump_numbers varchar(64) not null default '1,2,3';

update station
set pump_count = 3,
    active_pump_numbers = '1,3'
where name = 'ГНП';
