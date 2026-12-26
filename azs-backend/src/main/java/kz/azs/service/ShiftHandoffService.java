package kz.azs.service;

import kz.azs.domain.Operator;
import kz.azs.domain.Shift;
import kz.azs.domain.ShiftHandoff;
import kz.azs.domain.Station;
import kz.azs.repo.OperatorRepository;
import kz.azs.repo.ShiftHandoffRepository;
import kz.azs.repo.ShiftRepository;
import kz.azs.web.ForbiddenException;
import kz.azs.web.NotFoundException;
import kz.azs.web.dto.CreateShiftHandoffRequest;
import kz.azs.web.dto.ShiftHandoffDto;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.OffsetDateTime;

@Service
@Transactional
public class ShiftHandoffService {
    private final ShiftHandoffRepository handoffs;
    private final ShiftRepository shifts;
    private final OperatorRepository operators;
    private final AuthService auth;
    private final AuditEventService audit;

    public ShiftHandoffService(ShiftHandoffRepository handoffs, ShiftRepository shifts,
                               OperatorRepository operators, AuthService auth, AuditEventService audit) {
        this.handoffs = handoffs;
        this.shifts = shifts;
        this.operators = operators;
        this.auth = auth;
        this.audit = audit;
    }

    @Transactional(readOnly = true)
    public ShiftHandoffDto current() {
        Station station = auth.currentStation();
        ShiftHandoff handoff = handoffs.findFirstByStationIdAndStatusOrderByCreatedAtDesc(
                station.getId(), ShiftHandoff.WAITING).orElse(null);
        return handoff == null ? null : toDto(handoff);
    }

    public ShiftHandoffDto create(CreateShiftHandoffRequest request) {
        Station station = auth.currentStation();
        if (handoffs.existsByStationIdAndStatus(station.getId(), ShiftHandoff.WAITING)) {
            throw new IllegalArgumentException("Смена уже передана другому оператору");
        }

        long shiftId = parseId(request.previousShiftId(), "Смена");
        Shift previous;
        if (auth.isAdmin()) {
            previous = shifts.findWithDetailsByIdAndStationId(shiftId, station.getId())
                    .orElseThrow(() -> new NotFoundException("Предыдущая смена не найдена"));
        } else {
            Operator currentOperator = auth.currentOperatorUser().getOperator();
            previous = shifts.findWithDetailsByIdAndStationIdAndOperatorId(
                            shiftId, station.getId(), currentOperator.getId())
                    .orElseThrow(() -> new NotFoundException("Предыдущая смена не найдена"));
        }
        Operator sender = previous.getOperator();
        Shift latest = shifts.findFirstByStationIdOrderByStartedAtDesc(station.getId())
                .orElseThrow(() -> new NotFoundException("На станции нет смен"));
        if (!latest.getId().equals(previous.getId())) {
            throw new IllegalArgumentException("Передать можно только последнюю смену станции");
        }

        long targetId = parseId(request.toOperatorId(), "Оператор");
        Operator target = operators.findByIdAndStationId(targetId, station.getId())
                .filter(Operator::isActive)
                .orElseThrow(() -> new NotFoundException("Оператор не найден или отключён"));
        ShiftHandoff handoff = new ShiftHandoff();
        handoff.setStation(station);
        handoff.setFromOperator(sender);
        handoff.setToOperator(target);
        handoff.setPreviousShift(previous);
        handoff.setStatus(ShiftHandoff.WAITING);
        ShiftHandoff saved = handoffs.save(handoff);
        audit.handoff("SHIFT_HANDOFF_CREATE", saved,
                sender.getFullName() + " передал смену оператору " + target.getFullName());
        return toDto(saved);
    }

    public void cancel(Long id) {
        auth.requireAdmin();
        ShiftHandoff handoff = handoffs.findByIdAndStationId(id, auth.currentStation().getId())
                .orElseThrow(() -> new NotFoundException("Передача смены не найдена"));
        if (!ShiftHandoff.WAITING.equals(handoff.getStatus())) {
            throw new IllegalArgumentException("Можно отменить только активную передачу");
        }
        handoff.setStatus(ShiftHandoff.CANCELLED);
        handoff.setCancelledAt(OffsetDateTime.now());
        audit.handoff("SHIFT_HANDOFF_CANCEL", handoff, "Администратор отменил передачу смены");
    }

    /** Оператор-получатель получает право только после сохранения своей смены. */
    public void completeForRecipient(Station station, Operator recipient) {
        handoffs.findFirstByStationIdAndToOperatorIdAndStatusOrderByCreatedAtDesc(
                        station.getId(), recipient.getId(), ShiftHandoff.WAITING)
                .ifPresent(handoff -> {
                    handoff.setStatus(ShiftHandoff.COMPLETED);
                    handoff.setCompletedAt(OffsetDateTime.now());
                    audit.handoff("SHIFT_HANDOFF_COMPLETE", handoff,
                            "Оператор " + recipient.getFullName() + " заполнил переданную смену");
                });
    }

    /** На станции с историей смен оператор может начать работу только по активной передаче. */
    @Transactional(readOnly = true)
    public void requireNewShiftAccess(Station station, Operator operator, boolean hasHistory) {
        if (!hasHistory) return;
        ShiftHandoff handoff = handoffs.findFirstByStationIdAndStatusOrderByCreatedAtDesc(
                        station.getId(), ShiftHandoff.WAITING)
                .orElseThrow(() -> new ForbiddenException("Смена ещё не передана оператору"));
        if (!handoff.getToOperator().getId().equals(operator.getId())) {
            throw new ForbiddenException("Сейчас смену должен заполнить оператор " + handoff.getToOperator().getFullName());
        }
    }

    private static long parseId(String value, String label) {
        try {
            return Long.parseLong(value);
        } catch (Exception e) {
            throw new NotFoundException(label + " не найдена");
        }
    }

    private static ShiftHandoffDto toDto(ShiftHandoff h) {
        return new ShiftHandoffDto(
                String.valueOf(h.getId()),
                String.valueOf(h.getPreviousShift().getId()),
                String.valueOf(h.getFromOperator().getId()),
                h.getFromOperator().getFullName(),
                String.valueOf(h.getToOperator().getId()),
                h.getToOperator().getFullName(),
                h.getStatus(),
                h.getCreatedAt());
    }
}
