import { Type } from "class-transformer";
import { IsInt, IsOptional, Max, Min } from "class-validator";

export class ListarVideosDto {
	@IsOptional()
	@Type(() => Number)
	@IsInt()
	@Min(1)
	pagina = 1;

	@IsOptional()
	@Type(() => Number)
	@IsInt()
	@Min(1)
	@Max(100)
	tamanho = 20;
}
