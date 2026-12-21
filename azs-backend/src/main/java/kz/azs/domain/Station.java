package kz.azs.domain;

import jakarta.persistence.*;
import lombok.Getter;
import lombok.NoArgsConstructor;
import lombok.Setter;
import org.hibernate.annotations.CreationTimestamp;

import java.time.OffsetDateTime;

@Entity
@Table(name = "station")
@Getter @Setter @NoArgsConstructor
public class Station {

    @Id @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @Column(nullable = false)
    private String name;

    @Column(name = "pump_count", nullable = false)
    private short pumpCount = 3;

    /** Номера колонок, которые участвуют в учёте, например "1,3" для ГНП. */
    @Column(name = "active_pump_numbers", nullable = false, length = 64)
    private String activePumpNumbers = "1,2,3";

    @CreationTimestamp
    @Column(name = "created_at", nullable = false, updatable = false)
    private OffsetDateTime createdAt;
}
