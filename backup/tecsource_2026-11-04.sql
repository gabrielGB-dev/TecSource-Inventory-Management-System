-- MySQL dump 10.13  Distrib 8.0.46, for Win64 (x86_64)
--
-- Host: localhost    Database: tecsource
-- ------------------------------------------------------
-- Server version	8.0.46

/*!40101 SET @OLD_CHARACTER_SET_CLIENT=@@CHARACTER_SET_CLIENT */;
/*!40101 SET @OLD_CHARACTER_SET_RESULTS=@@CHARACTER_SET_RESULTS */;
/*!40101 SET @OLD_COLLATION_CONNECTION=@@COLLATION_CONNECTION */;
/*!50503 SET NAMES utf8mb4 */;
/*!40103 SET @OLD_TIME_ZONE=@@TIME_ZONE */;
/*!40103 SET TIME_ZONE='+00:00' */;
/*!40014 SET @OLD_UNIQUE_CHECKS=@@UNIQUE_CHECKS, UNIQUE_CHECKS=0 */;
/*!40014 SET @OLD_FOREIGN_KEY_CHECKS=@@FOREIGN_KEY_CHECKS, FOREIGN_KEY_CHECKS=0 */;
/*!40101 SET @OLD_SQL_MODE=@@SQL_MODE, SQL_MODE='NO_AUTO_VALUE_ON_ZERO' */;
/*!40111 SET @OLD_SQL_NOTES=@@SQL_NOTES, SQL_NOTES=0 */;

--
-- Table structure for table `movimentacoes`
--

DROP TABLE IF EXISTS `movimentacoes`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `movimentacoes` (
  `id` int unsigned NOT NULL AUTO_INCREMENT,
  `rolo_id` int unsigned NOT NULL,
  `tipo` enum('entrada','saida','ajuste','estorno') COLLATE utf8mb4_unicode_ci NOT NULL,
  `metros` decimal(10,2) NOT NULL,
  `usuario` varchar(100) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `observacao` varchar(255) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `client_key` varchar(64) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `cancelada_em` timestamp NULL DEFAULT NULL,
  `cancelada_por` varchar(100) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `estorno_de_id` int unsigned DEFAULT NULL,
  `criado_em` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_mov_client_key` (`client_key`),
  KEY `fk_mov_rolos` (`rolo_id`),
  KEY `idx_mov_criado` (`criado_em`),
  KEY `idx_mov_tipo_criado` (`tipo`,`criado_em`),
  KEY `idx_mov_estorno` (`estorno_de_id`),
  CONSTRAINT `fk_mov_rolos` FOREIGN KEY (`rolo_id`) REFERENCES `rolos` (`id`)
) ENGINE=InnoDB AUTO_INCREMENT=48 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Dumping data for table `movimentacoes`
--

LOCK TABLES `movimentacoes` WRITE;
/*!40000 ALTER TABLE `movimentacoes` DISABLE KEYS */;
INSERT INTO `movimentacoes` VALUES (1,1,'entrada',30.00,'Gabriel','Entrada inicial no cadastro do tecido',NULL,NULL,NULL,NULL,'2026-10-28 21:43:41'),(2,1,'saida',15.00,'Gabriel',NULL,NULL,NULL,NULL,NULL,'2026-10-28 21:48:56'),(3,2,'entrada',20.00,'Gabriel','Entrada de rolo',NULL,NULL,NULL,NULL,'2026-10-28 21:49:11'),(4,1,'saida',5.00,'Gabriel',NULL,NULL,NULL,NULL,NULL,'2026-10-31 01:05:24'),(5,1,'saida',5.00,'Gabriel',NULL,NULL,NULL,NULL,NULL,'2026-10-31 01:11:37'),(6,3,'entrada',20.00,'Gabriel','Entrada de rolo',NULL,NULL,NULL,NULL,'2026-10-31 04:09:41'),(7,4,'entrada',30.00,'Gabriel','Entrada inicial no cadastro do tecido',NULL,NULL,NULL,NULL,'2026-11-03 14:58:45'),(8,5,'entrada',30.00,'Gabriel','Entrada inicial no cadastro do tecido',NULL,NULL,NULL,NULL,'2026-11-03 14:59:48'),(9,4,'saida',5.00,'Gabriel',NULL,'bbc84915-7734-4876-a68a-8f4fd8a2ac47',NULL,NULL,NULL,'2026-11-04 11:44:09'),(10,2,'saida',10.00,'Gabriel',NULL,'59e8aedd-64a1-418b-a4f4-8f60a831de6b',NULL,NULL,NULL,'2026-11-04 11:46:15'),(11,5,'saida',14.00,'Gabriel',NULL,'b5a5e989-e32b-45bb-8c02-c9dc878302ad',NULL,NULL,NULL,'2026-11-04 11:46:37'),(12,6,'entrada',10.00,'Gabriel','Entrada de rolo',NULL,NULL,NULL,NULL,'2026-11-04 12:55:54'),(13,4,'ajuste',-1.00,'Gabriel','Contagem física','7667410b-9188-4211-bd96-fce5c781595e',NULL,NULL,NULL,'2026-11-04 14:42:26'),(14,4,'saida',1.00,'Gabriel',NULL,'f7c48a39-34de-43c8-a475-07e835e5630f','2026-11-04 15:42:12','Gabriel',NULL,'2026-11-04 15:41:29'),(15,4,'estorno',-1.00,'Gabriel','erro',NULL,NULL,NULL,14,'2026-11-04 15:42:12'),(16,1,'ajuste',-2.00,'Gabriel','Contagem física','c63c4b31-8c1b-4a0e-ae01-92c25f0930b2',NULL,NULL,NULL,'2026-11-04 15:44:20'),(17,7,'entrada',10.00,'Gabriel','Entrada de rolo',NULL,NULL,NULL,NULL,'2026-11-04 15:48:49'),(18,1,'ajuste',1.50,'Gabriel','Contagem física','1bd39953-d45a-4c24-93e0-f6c1de7221f4','2026-11-04 15:53:50','Gabriel',NULL,'2026-11-04 15:53:06'),(19,1,'estorno',-1.50,'Gabriel','Estorno do lançamento #18',NULL,NULL,NULL,18,'2026-11-04 15:53:50'),(20,2,'saida',5.00,'Gabriel',NULL,'8310726c-0847-4dfb-94c4-3e1c43c70a19',NULL,NULL,NULL,'2026-11-04 17:15:07'),(21,4,'ajuste',-4.00,'Gabriel','Contagem física','5401a16a-eaea-43d6-91f6-81333033eece',NULL,NULL,NULL,'2026-11-04 17:15:50'),(22,8,'entrada',10.00,'Gabriel','Entrada inicial no cadastro do tecido',NULL,NULL,NULL,NULL,'2026-11-04 17:16:32'),(23,3,'saida',10.00,'Gabriel',NULL,'abdd1a4b-0ba1-4fc4-816f-b5d75a270d8d',NULL,NULL,NULL,'2026-11-04 17:19:36'),(24,8,'entrada',30.00,'Gabriel','Reposição de metragem no rolo',NULL,NULL,NULL,NULL,'2026-11-04 17:20:45'),(25,7,'saida',5.00,'Gabriel',NULL,'1ac6bffd-7393-42d9-a308-375ef8c3588b',NULL,NULL,NULL,'2026-11-04 17:21:43'),(26,9,'entrada',5.00,'Gabriel','Entrada inicial no cadastro do tecido',NULL,'2026-11-04 17:22:46','Gabriel',NULL,'2026-11-04 17:22:12'),(27,9,'estorno',-5.00,'Gabriel','Estorno do lançamento #26',NULL,NULL,NULL,26,'2026-11-04 17:22:46'),(28,3,'ajuste',-1.00,'Gabriel','Contagem física','4ed4c9f3-a6a2-4e85-ae25-2d93629bf5f5',NULL,NULL,NULL,'2026-11-04 17:32:19'),(29,9,'entrada',15.00,'Gabriel','Reposição de metragem no rolo',NULL,NULL,NULL,NULL,'2026-11-04 17:34:32'),(30,2,'saida',5.00,'Gabriel',NULL,'ea017147-712d-451e-92d4-0c1af78308f8',NULL,NULL,NULL,'2026-11-04 17:39:50'),(31,3,'ajuste',-1.00,'Gabriel','Contagem física','a3974b74-894e-4a62-9b18-fe5a845842ae','2026-11-04 17:40:44','Gabriel',NULL,'2026-11-04 17:40:26'),(32,3,'estorno',1.00,'Gabriel','Estorno do lançamento #31',NULL,NULL,NULL,31,'2026-11-04 17:40:44'),(33,10,'entrada',3.00,'Gabriel','Entrada inicial no cadastro do tecido',NULL,NULL,NULL,NULL,'2026-11-04 17:41:10'),(34,3,'saida',5.00,'Gabriel',NULL,'810c1736-8f98-4720-b987-8616e4bfd56d',NULL,NULL,NULL,'2026-11-04 17:44:34'),(35,7,'saida',3.00,'Gabriel',NULL,'058ca077-9716-4d85-a7b0-dbb8387f6839',NULL,NULL,NULL,'2026-11-04 17:47:58'),(36,4,'entrada',80.00,'Gabriel','Reposição de metragem no rolo',NULL,NULL,NULL,NULL,'2026-11-04 17:50:26'),(37,7,'entrada',20.00,'Gabriel','Reposição de metragem no rolo',NULL,NULL,NULL,NULL,'2026-11-04 17:50:36'),(38,10,'entrada',20.00,'Gabriel','Reposição de metragem no rolo',NULL,NULL,NULL,NULL,'2026-11-04 17:50:42'),(39,4,'saida',5.00,'Gabriel',NULL,'86e8b52f-4768-4ccb-b9d2-c7caa328164c',NULL,NULL,NULL,'2026-11-04 17:52:38'),(40,4,'ajuste',-15.00,'Gabriel','Contagem física','01d79257-cdb6-45d4-ab0d-fca67b3cca1d','2026-11-04 17:53:48','Gabriel',NULL,'2026-11-04 17:53:33'),(41,4,'estorno',15.00,'Gabriel','Estorno do lançamento #40',NULL,NULL,NULL,40,'2026-11-04 17:53:48'),(42,10,'saida',10.00,'Gabriel',NULL,'83d6fd01-d2d4-452a-bcf4-515f7a410d81',NULL,NULL,NULL,'2026-11-04 17:54:33'),(43,4,'saida',5.00,'Gabriel',NULL,'9fd5c9d5-76f7-4847-b9a0-d6e561b0e80d','2026-11-04 17:57:27','Gabriel',NULL,'2026-11-04 17:57:06'),(44,4,'estorno',-5.00,'Gabriel','Estorno do lançamento #43',NULL,NULL,NULL,43,'2026-11-04 17:57:27'),(45,4,'ajuste',-15.00,'Gabriel','Contagem física','5f56b835-e8cb-4c7c-8a33-4d71122e1001',NULL,NULL,NULL,'2026-11-04 17:57:41'),(46,4,'saida',5.00,'Gabriel',NULL,'b6cd09a9-6769-4957-8159-a7e36d12dc15','2026-11-04 18:20:49','Gabriel',NULL,'2026-11-04 18:19:45'),(47,4,'estorno',-5.00,'Gabriel','Estorno do lançamento #46',NULL,NULL,NULL,46,'2026-11-04 18:20:49');
/*!40000 ALTER TABLE `movimentacoes` ENABLE KEYS */;
UNLOCK TABLES;

--
-- Table structure for table `rolos`
--

DROP TABLE IF EXISTS `rolos`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `rolos` (
  `id` int unsigned NOT NULL AUTO_INCREMENT,
  `tecido_id` int unsigned NOT NULL,
  `codigo_qr` varchar(20) COLLATE utf8mb4_unicode_ci NOT NULL,
  `metragem_inicial` decimal(10,2) NOT NULL,
  `metragem_atual` decimal(10,2) NOT NULL,
  `status` enum('ativo','esgotado') COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'ativo',
  `criado_em` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `codigo_qr` (`codigo_qr`),
  KEY `idx_rolos_tecido_stat` (`tecido_id`,`status`),
  CONSTRAINT `fk_rolos_tecidos` FOREIGN KEY (`tecido_id`) REFERENCES `tecidos` (`id`)
) ENGINE=InnoDB AUTO_INCREMENT=11 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Dumping data for table `rolos`
--

LOCK TABLES `rolos` WRITE;
/*!40000 ALTER TABLE `rolos` DISABLE KEYS */;
INSERT INTO `rolos` VALUES (1,2,'ROL-4F38FB85',30.00,3.00,'ativo','2026-10-28 21:43:41'),(2,1,'ROL-0ED0E1A3',20.00,0.00,'esgotado','2026-10-28 21:49:11'),(3,1,'ROL-2F1F33C2F8C0',20.00,4.00,'ativo','2026-10-31 04:09:41'),(4,3,'ROL-6E7FD4041F22',110.00,80.00,'ativo','2026-11-03 14:58:45'),(5,4,'ROL-A97B8205EEC7',30.00,16.00,'ativo','2026-11-03 14:59:48'),(6,2,'ROL-8901E0255B17',10.00,10.00,'ativo','2026-11-04 12:55:54'),(7,1,'ROL-1A4AF2F60FBE',30.00,22.00,'ativo','2026-11-04 15:48:49'),(8,5,'ROL-D6D79018D2F1',40.00,40.00,'ativo','2026-11-04 17:16:32'),(9,6,'ROL-4CF25C9B816D',20.00,15.00,'ativo','2026-11-04 17:22:12'),(10,7,'ROL-F0DF6A6CDFFF',23.00,13.00,'ativo','2026-11-04 17:41:10');
/*!40000 ALTER TABLE `rolos` ENABLE KEYS */;
UNLOCK TABLES;

--
-- Table structure for table `tecidos`
--

DROP TABLE IF EXISTS `tecidos`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `tecidos` (
  `id` int unsigned NOT NULL AUTO_INCREMENT,
  `codigo` varchar(30) COLLATE utf8mb4_unicode_ci NOT NULL,
  `nome` varchar(120) COLLATE utf8mb4_unicode_ci NOT NULL,
  `estoque_minimo_m` decimal(10,2) NOT NULL DEFAULT '10.00',
  `localizacao` varchar(60) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `criado_em` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `codigo` (`codigo`),
  KEY `idx_tecidos_nome` (`nome`),
  KEY `idx_tecidos_local` (`localizacao`)
) ENGINE=InnoDB AUTO_INCREMENT=8 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Dumping data for table `tecidos`
--

LOCK TABLES `tecidos` WRITE;
/*!40000 ALTER TABLE `tecidos` DISABLE KEYS */;
INSERT INTO `tecidos` VALUES (1,'TEX-001','Linho Off-White',10.00,NULL,'2026-10-28 21:32:17'),(2,'TEX-002','Linho Bege White',10.00,'Corredor A - Prateleira 2','2026-10-28 21:43:41'),(3,'TEX-003','Veludo Dark Olive',10.00,NULL,'2026-11-03 14:58:45'),(4,'TEX-004','Veludo Deep Black',10.00,NULL,'2026-11-03 14:59:48'),(5,'TEX-006','Linho Violeta',25.00,NULL,'2026-11-04 17:16:32'),(6,'TEX-007','Linho Pink',15.00,NULL,'2026-11-04 17:22:12'),(7,'TEX-008','Branco',15.00,NULL,'2026-11-04 17:41:10');
/*!40000 ALTER TABLE `tecidos` ENABLE KEYS */;
UNLOCK TABLES;

--
-- Temporary view structure for view `vw_saldo_tecidos`
--

DROP TABLE IF EXISTS `vw_saldo_tecidos`;
/*!50001 DROP VIEW IF EXISTS `vw_saldo_tecidos`*/;
SET @saved_cs_client     = @@character_set_client;
/*!50503 SET character_set_client = utf8mb4 */;
/*!50001 CREATE VIEW `vw_saldo_tecidos` AS SELECT 
 1 AS `id`,
 1 AS `codigo`,
 1 AS `nome`,
 1 AS `estoque_minimo_m`,
 1 AS `localizacao`,
 1 AS `saldo_m`,
 1 AS `rolos_ativos`,
 1 AS `consumo_30d`,
 1 AS `cortado_total_m`,
 1 AS `cobertura_dias`,
 1 AS `ultima_movimentacao`,
 1 AS `situacao`*/;
SET character_set_client = @saved_cs_client;

--
-- Dumping events for database 'tecsource'
--

--
-- Dumping routines for database 'tecsource'
--

--
-- Final view structure for view `vw_saldo_tecidos`
--

/*!50001 DROP VIEW IF EXISTS `vw_saldo_tecidos`*/;
/*!50001 SET @saved_cs_client          = @@character_set_client */;
/*!50001 SET @saved_cs_results         = @@character_set_results */;
/*!50001 SET @saved_col_connection     = @@collation_connection */;
/*!50001 SET character_set_client      = utf8mb4 */;
/*!50001 SET character_set_results     = utf8mb4 */;
/*!50001 SET collation_connection      = utf8mb4_0900_ai_ci */;
/*!50001 CREATE ALGORITHM=UNDEFINED */
/*!50013 DEFINER=`root`@`localhost` SQL SECURITY DEFINER */
/*!50001 VIEW `vw_saldo_tecidos` AS select `t`.`id` AS `id`,`t`.`codigo` AS `codigo`,`t`.`nome` AS `nome`,`t`.`estoque_minimo_m` AS `estoque_minimo_m`,`t`.`localizacao` AS `localizacao`,coalesce(`s`.`saldo_m`,0) AS `saldo_m`,coalesce(`s`.`rolos_ativos`,0) AS `rolos_ativos`,coalesce(`c`.`consumo_30d`,0) AS `consumo_30d`,coalesce(`k`.`cortado_total_m`,0) AS `cortado_total_m`,(case when (coalesce(`c`.`consumo_30d`,0) > 0) then round((coalesce(`s`.`saldo_m`,0) / (`c`.`consumo_30d` / 30)),1) else NULL end) AS `cobertura_dias`,`u`.`ultima_movimentacao` AS `ultima_movimentacao`,((case when (coalesce(`s`.`saldo_m`,0) <= 0) then 'critico' when (coalesce(`s`.`saldo_m`,0) < `t`.`estoque_minimo_m`) then 'baixo' else 'ok' end) collate utf8mb4_unicode_ci) AS `situacao` from ((((`tecidos` `t` left join (select `rolos`.`tecido_id` AS `tecido_id`,sum(`rolos`.`metragem_atual`) AS `saldo_m`,count((case when (`rolos`.`metragem_atual` > 0) then 1 end)) AS `rolos_ativos` from `rolos` where (`rolos`.`status` = 'ativo') group by `rolos`.`tecido_id`) `s` on((`s`.`tecido_id` = `t`.`id`))) left join (select `r`.`tecido_id` AS `tecido_id`,sum(`m`.`metros`) AS `consumo_30d` from (`movimentacoes` `m` join `rolos` `r` on((`r`.`id` = `m`.`rolo_id`))) where ((`m`.`tipo` = 'saida') and (`m`.`cancelada_em` is null) and (`m`.`criado_em` >= (curdate() - interval 29 day))) group by `r`.`tecido_id`) `c` on((`c`.`tecido_id` = `t`.`id`))) left join (select `r`.`tecido_id` AS `tecido_id`,sum(`m`.`metros`) AS `cortado_total_m` from (`movimentacoes` `m` join `rolos` `r` on((`r`.`id` = `m`.`rolo_id`))) where ((`m`.`tipo` = 'saida') and (`m`.`cancelada_em` is null)) group by `r`.`tecido_id`) `k` on((`k`.`tecido_id` = `t`.`id`))) left join (select `r`.`tecido_id` AS `tecido_id`,max(`m`.`criado_em`) AS `ultima_movimentacao` from (`movimentacoes` `m` join `rolos` `r` on((`r`.`id` = `m`.`rolo_id`))) group by `r`.`tecido_id`) `u` on((`u`.`tecido_id` = `t`.`id`))) */;
/*!50001 SET character_set_client      = @saved_cs_client */;
/*!50001 SET character_set_results     = @saved_cs_results */;
/*!50001 SET collation_connection      = @saved_col_connection */;
/*!40103 SET TIME_ZONE=@OLD_TIME_ZONE */;

/*!40101 SET SQL_MODE=@OLD_SQL_MODE */;
/*!40014 SET FOREIGN_KEY_CHECKS=@OLD_FOREIGN_KEY_CHECKS */;
/*!40014 SET UNIQUE_CHECKS=@OLD_UNIQUE_CHECKS */;
/*!40101 SET CHARACTER_SET_CLIENT=@OLD_CHARACTER_SET_CLIENT */;
/*!40101 SET CHARACTER_SET_RESULTS=@OLD_CHARACTER_SET_RESULTS */;
/*!40101 SET COLLATION_CONNECTION=@OLD_COLLATION_CONNECTION */;
/*!40111 SET SQL_NOTES=@OLD_SQL_NOTES */;

-- Dump completed on 2026-11-04 21:06:54
