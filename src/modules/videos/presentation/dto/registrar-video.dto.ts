import { ApiProperty } from "@nestjs/swagger";
import { IsInt, IsString, Length, Min } from "class-validator";

export class RegistrarVideoDto {
	@ApiProperty({ minLength: 1, maxLength: 255, example: "aula-01.mp4", description: "Extensões: mp4, avi, mov, mkv, wmv, flv, webm" })
	@IsString()
	@Length(1, 255)
	nomeArquivo!: string;

	@ApiProperty({ minimum: 1, example: 10485760, description: "Tamanho do arquivo; máximo de 500 MB (TAMANHO_MAXIMO_BYTES)" })
	@IsInt()
	@Min(1)
	tamanhoBytes!: number;

	@ApiProperty({ minLength: 1, maxLength: 255, example: "video/mp4", description: "Precisa começar com video/" })
	@IsString()
	@Length(1, 255)
	contentType!: string;
}
