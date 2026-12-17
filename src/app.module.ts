import { Module } from "@nestjs/common";
import { ConfigModule } from "@nestjs/config";
import { LoggerModule } from "./common/logging/logger.module";
import { MetricsModule } from "./common/metrics/metrics.module";
import { PrismaModule } from "./common/prisma/prisma.module";
import { HealthModule } from "./modules/health/health.module";
import { VideosModule } from "./modules/videos/videos.module";

@Module({
	imports: [ConfigModule.forRoot({ isGlobal: true }), LoggerModule, MetricsModule, PrismaModule, HealthModule, VideosModule],
})
export class AppModule {}
