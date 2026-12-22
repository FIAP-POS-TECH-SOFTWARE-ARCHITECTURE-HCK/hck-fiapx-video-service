import { ApiExcludeController } from "@nestjs/swagger";
import { Controller, Get } from "@nestjs/common";

@ApiExcludeController()
@Controller("health")
export class HealthController {
	@Get()
	verificar(): { status: "ok" } {
		return { status: "ok" };
	}
}
