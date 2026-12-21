package kz.azs.repo;

import kz.azs.domain.ShiftHandoff;
import org.springframework.data.jpa.repository.EntityGraph;
import org.springframework.data.jpa.repository.JpaRepository;

import java.util.Optional;

public interface ShiftHandoffRepository extends JpaRepository<ShiftHandoff, Long> {
    @EntityGraph(attributePaths = {"station", "fromOperator", "toOperator", "previousShift"})
    Optional<ShiftHandoff> findFirstByStationIdAndStatusOrderByCreatedAtDesc(Long stationId, String status);

    @EntityGraph(attributePaths = {"station", "fromOperator", "toOperator", "previousShift"})
    Optional<ShiftHandoff> findFirstByStationIdAndToOperatorIdAndStatusOrderByCreatedAtDesc(
            Long stationId, Long toOperatorId, String status);

    @EntityGraph(attributePaths = {"station", "fromOperator", "toOperator", "previousShift"})
    Optional<ShiftHandoff> findByIdAndStationId(Long id, Long stationId);

    boolean existsByStationIdAndStatus(Long stationId, String status);
}
