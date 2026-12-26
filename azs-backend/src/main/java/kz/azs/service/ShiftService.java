package kz.azs.service;

import kz.azs.domain.FuelPrice;
import kz.azs.domain.FuelReading;
import kz.azs.domain.Operator;
import kz.azs.domain.SalaryConfig;
import kz.azs.domain.Station;
import kz.azs.domain.Shift;
import kz.azs.domain.ShiftBreakdown;
import kz.azs.repo.OperatorRepository;
import kz.azs.repo.ShiftRepository;
import kz.azs.web.NotFoundException;
import kz.azs.web.ForbiddenException;
import kz.azs.web.dto.PumpReadingDto;
import kz.azs.web.dto.ShiftDto;
import kz.azs.web.dto.ShiftContinuationDto;
import org.springframework.data.domain.PageRequest;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.LocalDate;
import java.time.LocalTime;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.List;
import java.util.HashMap;
import java.util.Map;

@Service
@Transactional
public class ShiftService {

    private final ShiftRepository shifts;
    private final OperatorRepository operators;
    private final SettingsService settings;
    private final FuelPriceService fuelPrices;
    private final AzsMapper mapper;
    private final AuthService auth;
    private final AuditEventService audit;
    private final ShiftHandoffService handoffs;

    public ShiftService(ShiftRepository shifts, OperatorRepository operators,
                         SettingsService settings, FuelPriceService fuelPrices,
                          AzsMapper mapper, AuthService auth, AuditEventService audit, ShiftHandoffService handoffs) {
        this.shifts = shifts;
        this.operators = operators;
        this.settings = settings;
        this.fuelPrices = fuelPrices;
        this.mapper = mapper;
        this.auth = auth;
        this.audit = audit;
        this.handoffs = handoffs;
    }

    @Transactional(readOnly = true)
    public List<ShiftDto> list() {
        SalaryConfig config = settings.requireConfig();
        List<Shift> stationShifts = auth.isAdmin()
                ? shifts.findAllByStationIdOrderByStartedAtDesc(auth.currentStation().getId())
                : shifts.findAllByStationIdAndOperatorIdOrderByStartedAtDesc(
                        auth.currentStation().getId(), auth.currentOperatorUser().getOperator().getId());
        return stationShifts.stream()
                .map(s -> mapper.toDto(s, config)).toList();
    }

    @Transactional(readOnly = true)
    public ShiftDto get(Long id) {
        return mapper.toDto(load(id), settings.requireConfig());
    }

    @Transactional(readOnly = true)
    public ShiftContinuationDto continuation() {
        Shift latest = shifts.findFirstByStationIdOrderByEndedAtDesc(auth.currentStation().getId()).orElse(null);
        if (latest == null) return new ShiftContinuationDto(null, null, List.of());
        List<PumpReadingDto> pumps = latest.getReadings().stream()
                .map(r -> new PumpReadingDto(
                        r.getPumpNumber(),
                        r.getReadingEnd(),
                        r.getReadingEnd(),
                        BigDecimal.ZERO,
                        nz(r.getDiscountLiters()),
                        nz(r.getDiscountPrice()),
                        nz(r.getBasePrice())))
                .toList();
        return new ShiftContinuationDto(
                latest.getEndedAt().toLocalDate().toString(),
                latest.getEndedAt().toLocalTime().format(java.time.format.DateTimeFormatter.ofPattern("HH:mm")),
                pumps);
    }

    public ShiftDto create(ShiftDto dto) {
        Station station = auth.currentStation();
        if (!auth.isAdmin()) {
            handoffs.requireNewShiftAccess(station, auth.currentOperatorUser().getOperator(),
                    shifts.existsByStationId(station.getId()));
        }
        Shift shift = new Shift();
        shift.setStation(station);
        apply(shift, dto);
        validateOpeningReadings(shift, null, !auth.isAdmin());
        setReadingPrices(shift, fuelPrices.currentByPump(), Map.of());
        Shift saved = shifts.save(shift);
        if (!auth.isAdmin()) {
            handoffs.completeForRecipient(station, auth.currentOperatorUser().getOperator());
        }
        audit.shift("CREATE", saved, describe(saved));
        return mapper.toDto(saved, settings.requireConfig());
    }

    public ShiftDto update(Long id, ShiftDto dto) {
        if (!auth.isAdmin()) throw new ForbiddenException("Оператор не может изменять сохранённую смену");
        Shift shift = load(id);
        Map<Short, PriceSnapshot> oldPrices = new HashMap<>();
        shift.getReadings().forEach(r -> oldPrices.put(r.getPumpNumber(),
                new PriceSnapshot(r.getDiscountPrice(), r.getBasePrice())));
        // Удаляем старые показания и сбрасываем в БД ДО вставки новых,
        // иначе INSERT с тем же (shift_id, pump_number) упрётся в unique-constraint.
        shift.getReadings().clear();
        shifts.flush();
        apply(shift, dto);
        validateOpeningReadings(shift, id, false);
        setReadingPrices(shift, fuelPrices.currentByPump(), oldPrices);
        Shift saved = shifts.save(shift);
        audit.shift("UPDATE", saved, describe(saved));
        return mapper.toDto(saved, settings.requireConfig());
    }

    public void delete(Long id) {
        auth.requireAdmin();
        Station station = auth.currentStation();
        Shift shift = load(id);
        if (!shift.getStation().getId().equals(station.getId())) throw new NotFoundException("Смена не найдена: " + id);
        audit.shift("DELETE", shift, "Удалена смена");
        shifts.delete(shift);
    }

    public ShiftDto setCashCollected(Long id, boolean collected, BigDecimal cashReceived, BigDecimal voucherReceived) {
        auth.requireAdmin();
        Shift shift = load(id);
        if (collected) {
            if (cashReceived == null || cashReceived.signum() < 0) {
                throw new IllegalArgumentException("Укажите фактически принятую сумму");
            }
            BigDecimal expectedCash = mapper.toDto(shift, settings.requireConfig()).totalCash().max(BigDecimal.ZERO);
            if (cashReceived.compareTo(expectedCash) > 0) {
                throw new IllegalArgumentException("Принятая сумма не может быть больше кассы смены");
            }
            shift.setCashReceived(cashReceived);

            BigDecimal expectedVouchers = mapper.toDto(shift, settings.requireConfig()).voucherLiters();
            if (expectedVouchers.signum() > 0) {
                if (voucherReceived == null || voucherReceived.signum() < 0) {
                    throw new IllegalArgumentException("Укажите фактически принятые талоны");
                }
                if (voucherReceived.compareTo(expectedVouchers) > 0) {
                    throw new IllegalArgumentException("Принято талонов больше, чем по смене");
                }
                shift.setVoucherReceived(voucherReceived);
            } else {
                shift.setVoucherReceived(null);
            }
        } else {
            shift.setCashReceived(null);
            shift.setVoucherReceived(null);
        }
        shift.setCashCollected(collected);
        Shift saved = shifts.save(shift);
        audit.shift(collected ? "CASH_COLLECTED" : "CASH_COLLECTION_REOPENED", saved,
                collected ? "Отмечена инкассация" : "Снята отметка инкассации");
        return mapper.toDto(saved, settings.requireConfig());
    }

    /** Переносит сырые поля DTO в сущность (операторы, время, колонки, разбивка). */
    private void apply(Shift shift, ShiftDto dto) {
        shift.setOperator(auth.isAdmin()
                ? operatorRef(dto.operatorId(), "Оператор")
                : auth.currentOperatorUser().getOperator());
        shift.setAcceptedBy(dto.receivedById() != null && !dto.receivedById().isBlank()
                ? operatorRef(dto.receivedById(), "Принявший смену")
                : null);
        OffsetDateTime shiftStart = toUtc(dto.startDate(), dto.startTime());
        OffsetDateTime shiftEnd = toUtc(dto.endDate(), dto.endTime());
        if (!shiftEnd.isAfter(shiftStart)) {
            throw new IllegalArgumentException("Время окончания должно быть позже времени начала");
        }
        // Пересечение по времени НЕ блокирует сохранение — фронт лишь предупреждает
        // красным. Это нужно, чтобы можно было вносить исторические смены (месяц назад
        // и т.п.), даже если границы совпадают или накладываются.
        shift.setStartedAt(shiftStart);
        shift.setEndedAt(shiftEnd);
        shift.setShiftType(normalizeShiftType(dto.shiftType()));

        List<FuelReading> readings = new ArrayList<>();
        BigDecimal totalRealization = BigDecimal.ZERO;
        BigDecimal legacyDiscountLiters = BigDecimal.ZERO;
        if (dto.pumps() != null) {
            for (PumpReadingDto p : dto.pumps()) {
                if (!activePumpNumbers(shift.getStation()).contains(p.pumpNumber())) {
                    throw new IllegalArgumentException("Колонка " + p.pumpNumber() + " сейчас недоступна на этой заправке");
                }
                // пустые строки колонок (нет начала и конца) не сохраняем
                BigDecimal start = nz(p.start());
                BigDecimal end = nz(p.end());
                if (start.signum() == 0 && end.signum() == 0) {
                    continue;
                }
                FuelReading r = new FuelReading();
                r.setPumpNumber((short) p.pumpNumber());
                r.setReadingStart(start);
                r.setReadingEnd(end);
                shift.addReading(r);
                readings.add(r);
                totalRealization = totalRealization.add(end.subtract(start).max(BigDecimal.ZERO));
                legacyDiscountLiters = legacyDiscountLiters.add(nz(p.discountLiters()));
            }
        }

        BigDecimal discountLiters = dto.discountLiters() != null
                ? nz(dto.discountLiters())
                : legacyDiscountLiters;
        if ("ГНП".equals(shift.getStation().getName())) {
            discountLiters = BigDecimal.ZERO;
        }
        if (discountLiters.signum() < 0 || discountLiters.compareTo(totalRealization) > 0) {
            throw new IllegalArgumentException("Скидочные литры не могут превышать общую реализацию");
        }
        allocateDiscountLiters(readings, totalRealization, discountLiters);

        ShiftBreakdown b = shift.getBreakdown();
        if (b == null) {
            b = new ShiftBreakdown();
            shift.setBreakdown(b);
        }
        // Ввод владельца — только литры и безнал. Цены 107/112 НЕ берём из формы:
        // на создании снапшотятся из настроек (см. create), при правке — остаются.
        b.setTalonyLiters("ГНП".equals(shift.getStation().getName()) ? BigDecimal.ZERO : nz(dto.voucherLiters()));
        b.setCardLiters("ГНП".equals(shift.getStation().getName()) ? BigDecimal.ZERO : nz(dto.cardLiters()));
        b.setDiscountLiters(discountLiters.setScale(2, RoundingMode.HALF_UP));
        // Kaspi QR не используется на станции ГНП.
        b.setKaspiQr("ГНП".equals(shift.getStation().getName()) ? BigDecimal.ZERO : nz(dto.kaspiQR()));
        b.setKaspiTransfer(nz(dto.kaspiTransfer()));
        b.setHalykQr(nz(dto.halykQR()));
        b.setHalykTransfer(nz(dto.halykTransfer()));
    }

    private void setReadingPrices(Shift shift, Map<Short, FuelPrice> currentPrices,
                                  Map<Short, PriceSnapshot> oldPrices) {
        for (FuelReading reading : shift.getReadings()) {
            PriceSnapshot old = oldPrices.get(reading.getPumpNumber());
            FuelPrice current = currentPrices.get(reading.getPumpNumber());
            if (old != null) {
                reading.setDiscountPrice(nz(old.discountPrice()));
                reading.setBasePrice(nz(old.basePrice()));
            } else if (current != null) {
                reading.setDiscountPrice(current.getDiscountPrice());
                reading.setBasePrice(current.getBasePrice());
            } else {
                throw new NotFoundException("Цены колонки не настроены: " + reading.getPumpNumber());
            }
        }
        if (!shift.getReadings().isEmpty()) {
            ShiftBreakdown b = shift.getBreakdown();
            b.setDiscountPrice(shift.getReadings().get(0).getDiscountPrice());
            b.setBasePrice(shift.getReadings().get(0).getBasePrice());
        } else if (currentPrices.containsKey((short) 1)) {
            ShiftBreakdown b = shift.getBreakdown();
            b.setDiscountPrice(currentPrices.get((short) 1).getDiscountPrice());
            b.setBasePrice(currentPrices.get((short) 1).getBasePrice());
        }
    }

    private record PriceSnapshot(BigDecimal discountPrice, BigDecimal basePrice) {}

    private static String describe(Shift shift) {
        return "Период " + shift.getStartedAt() + " – " + shift.getEndedAt()
                + ", показаний колонок: " + shift.getReadings().size();
    }

    /** Распределяет общую скидку по колонкам только для хранения и расчёта их цен. */
    private static void allocateDiscountLiters(List<FuelReading> readings,
                                               BigDecimal totalRealization,
                                               BigDecimal discountLiters) {
        BigDecimal remainingVolume = totalRealization;
        BigDecimal remainingDiscount = discountLiters.setScale(2, RoundingMode.HALF_UP);
        for (int i = 0; i < readings.size(); i++) {
            FuelReading reading = readings.get(i);
            BigDecimal volume = reading.getReadingEnd().subtract(reading.getReadingStart()).max(BigDecimal.ZERO);
            BigDecimal allocated;
            if (i == readings.size() - 1) {
                allocated = remainingDiscount.min(volume);
            } else if (volume.signum() == 0 || remainingVolume.signum() == 0) {
                allocated = BigDecimal.ZERO;
            } else {
                allocated = remainingDiscount.multiply(volume)
                        .divide(remainingVolume, 8, RoundingMode.HALF_UP)
                        .setScale(2, RoundingMode.HALF_UP)
                        .min(remainingDiscount)
                        .min(volume);
            }
            reading.setDiscountLiters(allocated);
            remainingDiscount = remainingDiscount.subtract(allocated).setScale(2, RoundingMode.HALF_UP);
            remainingVolume = remainingVolume.subtract(volume);
        }
    }

    private Shift load(Long id) {
        var loaded = auth.isAdmin()
                ? shifts.findWithDetailsByIdAndStationId(id, auth.currentStation().getId())
                : shifts.findWithDetailsByIdAndStationIdAndOperatorId(
                        id, auth.currentStation().getId(), auth.currentOperatorUser().getOperator().getId());
        return loaded
                .orElseThrow(() -> new NotFoundException("Смена не найдена: " + id));
    }

    /**
     * Для последовательных смен начало счётчика обязано совпадать с предыдущим
     * концом. У пересекающихся по времени смен общего «предыдущего» показания нет,
     * поэтому их сохраняем, как и обещает предупреждение в форме.
     */
    private void validateOpeningReadings(Shift shift, Long excludeId, boolean strict) {
        if (!strict && !shifts.findOverlapping(
                shift.getStation().getId(), shift.getStartedAt(), shift.getEndedAt(), excludeId
        ).isEmpty()) {
            return;
        }

        for (FuelReading reading : shift.getReadings()) {
            List<FuelReading> previous = shifts.findPreviousReading(
                    shift.getStation().getId(),
                    reading.getPumpNumber(),
                    shift.getStartedAt(),
                    excludeId,
                    PageRequest.of(0, 1)
            );
            if (previous.isEmpty()) {
                continue;
            }

            BigDecimal expectedStart = previous.get(0).getReadingEnd();
            if (reading.getReadingStart().compareTo(expectedStart) != 0) {
                throw new IllegalArgumentException(
                        "Колонка " + reading.getPumpNumber()
                                + ": начальное показание должно совпадать с конечным показанием предыдущей смены ("
                                + expectedStart + ")"
                );
            }
        }
    }

    private Operator operatorRef(String id, String label) {
        long opId;
        try {
            opId = Long.parseLong(id);
        } catch (NumberFormatException e) {
            throw new NotFoundException(label + " не найден: " + id);
        }
        return operators.findByIdAndStationId(opId, auth.currentStation().getId())
                .orElseThrow(() -> new NotFoundException(label + " не найден: " + id));
    }

    /** Допустимы только full|day|night; иначе по умолчанию «сутки». */
    private static String normalizeShiftType(String raw) {
        if (raw == null) return "full";
        return switch (raw) {
            case "full", "day", "night" -> raw;
            default -> "full";
        };
    }

    private static OffsetDateTime toUtc(String date, String time) {
        return LocalDate.parse(date)
                .atTime(LocalTime.parse(time))
                .atOffset(ZoneOffset.UTC);
    }

    private static BigDecimal nz(BigDecimal v) {
        return v != null ? v : BigDecimal.ZERO;
    }

    private static java.util.Set<Integer> activePumpNumbers(Station station) {
        return java.util.Arrays.stream(station.getActivePumpNumbers().split(","))
                .map(String::trim)
                .filter(value -> !value.isBlank())
                .map(Integer::parseInt)
                .collect(java.util.stream.Collectors.toSet());
    }
}
