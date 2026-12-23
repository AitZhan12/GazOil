package kz.azs.web.dto;

import java.math.BigDecimal;

/** Совпадает по форме с интерфейсом Operator на фронте. */
public record OperatorDto(
        String id,
        String name,
        boolean active,
        BigDecimal hourlyRate
) {}
