import { Module } from "@nestjs/common";
import { ScheduleModule } from "@nestjs/schedule";
import { VideosModule } from "../videos.module";
import { AgendadorVideos } from "./agendador";

@Module({
	imports: [ScheduleModule.forRoot(), VideosModule],
	providers: [AgendadorVideos],
})
export class AgendamentosModule {}
