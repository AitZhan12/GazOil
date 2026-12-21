package kz.azs.web.dto;

public record CreateShiftHandoffRequest(String previousShiftId, String toOperatorId) {}
