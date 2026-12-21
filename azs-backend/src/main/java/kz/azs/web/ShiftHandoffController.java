package kz.azs.web;

import kz.azs.service.ShiftHandoffService;
import kz.azs.web.dto.CreateShiftHandoffRequest;
import kz.azs.web.dto.ShiftHandoffDto;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/shift-handoffs")
public class ShiftHandoffController {
    private final ShiftHandoffService service;

    public ShiftHandoffController(ShiftHandoffService service) {
        this.service = service;
    }

    @GetMapping("/current")
    public ResponseEntity<ShiftHandoffDto> current() {
        ShiftHandoffDto handoff = service.current();
        return handoff == null ? ResponseEntity.noContent().build() : ResponseEntity.ok(handoff);
    }

    @PostMapping
    public ShiftHandoffDto create(@RequestBody CreateShiftHandoffRequest request) {
        return service.create(request);
    }

    @DeleteMapping("/{id}")
    public ResponseEntity<Void> cancel(@PathVariable Long id) {
        service.cancel(id);
        return ResponseEntity.noContent().build();
    }
}
