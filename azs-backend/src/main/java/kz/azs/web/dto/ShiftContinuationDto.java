package kz.azs.web.dto;

import java.util.List;

/** Минимальные данные для продолжения последней смены без раскрытия чужой смены. */
public record ShiftContinuationDto(
        String endDate,
        String endTime,
        List<PumpReadingDto> pumps
) {}
