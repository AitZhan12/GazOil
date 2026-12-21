package kz.azs.web.dto;

import java.util.List;

public record StationInfo(Long id, String name, int pumpCount, List<Integer> activePumpNumbers) {
}
