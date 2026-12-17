import { IsInt, IsString, Length, Min } from "class-validator";

export class RegistrarVideoDto {
	@IsString()
	@Length(1, 255)
	nomeArquivo!: string;

	@IsInt()
	@Min(1)
	tamanhoBytes!: number;

	@IsString()
	@Length(1, 255)
	contentType!: string;
}
