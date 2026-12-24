-- Оператор может передать следующую смену самому себе.
alter table shift_handoff
    drop constraint if exists chk_shift_handoff_operators;
