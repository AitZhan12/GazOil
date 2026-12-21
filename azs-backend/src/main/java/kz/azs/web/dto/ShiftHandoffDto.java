package kz.azs.web.dto;

import java.time.OffsetDateTime;

public record ShiftHandoffDto(
        String id,
        String previousShiftId,
        String fromOperatorId,
        String fromOperatorName,
        String toOperatorId,
        String toOperatorName,
        String status,
        OffsetDateTime createdAt
) {}
