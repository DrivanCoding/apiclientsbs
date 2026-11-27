-- ==============================================================================
-- Optimisation et nettoyage idempotent de la base `clientsbs` (SBS Client)
-- Date : 2026-11-20
--
-- IMPORTANT : Effectuer un `mysqldump` complet avant execution en production.
-- Ce script supprime uniquement les colonnes heritees de collectApp jamais mappees
-- ni utilisees par apiclientsbs, le front admin ou l'application Flutter sbsclient,
-- puis ajoute les index manquants sur les requetes critiques.
-- ==============================================================================

DELIMITER $$

DROP PROCEDURE IF EXISTS drop_fk_for_column_if_exists $$
CREATE PROCEDURE drop_fk_for_column_if_exists(
    IN p_table VARCHAR(128),
    IN p_column VARCHAR(128)
)
BEGIN
    DECLARE v_done INT DEFAULT 0;
    DECLARE v_fk_name VARCHAR(128);
    DECLARE cur CURSOR FOR
        SELECT CONSTRAINT_NAME
        FROM INFORMATION_SCHEMA.KEY_COLUMN_USAGE
        WHERE TABLE_SCHEMA = DATABASE()
          AND TABLE_NAME = p_table
          AND COLUMN_NAME = p_column
          AND REFERENCED_TABLE_NAME IS NOT NULL;
    DECLARE CONTINUE HANDLER FOR NOT FOUND SET v_done = 1;

    OPEN cur;
    read_loop: LOOP
        FETCH cur INTO v_fk_name;
        IF v_done = 1 THEN
            LEAVE read_loop;
        END IF;
        SET @sql = CONCAT('ALTER TABLE `', p_table, '` DROP FOREIGN KEY `', v_fk_name, '`');
        PREPARE stmt FROM @sql;
        EXECUTE stmt;
        DEALLOCATE PREPARE stmt;
    END LOOP;
    CLOSE cur;
END $$

DROP PROCEDURE IF EXISTS drop_index_if_exists $$
CREATE PROCEDURE drop_index_if_exists(
    IN p_table VARCHAR(128),
    IN p_index VARCHAR(128)
)
BEGIN
    IF EXISTS (
        SELECT 1
        FROM INFORMATION_SCHEMA.STATISTICS
        WHERE TABLE_SCHEMA = DATABASE()
          AND TABLE_NAME = p_table
          AND INDEX_NAME = p_index
    ) THEN
        SET @sql = CONCAT('ALTER TABLE `', p_table, '` DROP INDEX `', p_index, '`');
        PREPARE stmt FROM @sql;
        EXECUTE stmt;
        DEALLOCATE PREPARE stmt;
    END IF;
END $$

DROP PROCEDURE IF EXISTS drop_column_if_exists $$
CREATE PROCEDURE drop_column_if_exists(
    IN p_table VARCHAR(128),
    IN p_column VARCHAR(128)
)
BEGIN
    CALL drop_fk_for_column_if_exists(p_table, p_column);

    IF EXISTS (
        SELECT 1
        FROM INFORMATION_SCHEMA.COLUMNS
        WHERE TABLE_SCHEMA = DATABASE()
          AND TABLE_NAME = p_table
          AND COLUMN_NAME = p_column
    ) THEN
        SET @sql = CONCAT('ALTER TABLE `', p_table, '` DROP COLUMN `', p_column, '`');
        PREPARE stmt FROM @sql;
        EXECUTE stmt;
        DEALLOCATE PREPARE stmt;
    END IF;
END $$

DROP PROCEDURE IF EXISTS create_index_if_missing $$
CREATE PROCEDURE create_index_if_missing(
    IN p_table VARCHAR(128),
    IN p_index VARCHAR(128),
    IN p_definition TEXT
)
BEGIN
    IF EXISTS (
        SELECT 1
        FROM INFORMATION_SCHEMA.TABLES
        WHERE TABLE_SCHEMA = DATABASE()
          AND TABLE_NAME = p_table
    ) AND NOT EXISTS (
        SELECT 1
        FROM INFORMATION_SCHEMA.STATISTICS
        WHERE TABLE_SCHEMA = DATABASE()
          AND TABLE_NAME = p_table
          AND INDEX_NAME = p_index
    ) THEN
        SET @sql = CONCAT('ALTER TABLE `', p_table, '` ADD ', p_definition);
        PREPARE stmt FROM @sql;
        EXECUTE stmt;
        DEALLOCATE PREPARE stmt;
    END IF;
END $$

DELIMITER ;

-- ------------------------------------------------------------------------------
-- 1. Suppression des colonnes inutilisees sur `clients` (17 colonnes)
--    Conserves : idclient, code_client, nom, prenom, piece_identite,
--                num_piece_identite, adresse, code_postal, ville, email,
--                telephone_principal, mot_de_passe, commentaires,
--                photo_identite, signature, idag, is_first_login
-- ------------------------------------------------------------------------------
CALL drop_column_if_exists('clients', 'civilite');
CALL drop_column_if_exists('clients', 'date_naissance');
CALL drop_column_if_exists('clients', 'lieu_naissance');
CALL drop_column_if_exists('clients', 'nom_entreprise');
CALL drop_column_if_exists('clients', 'nationalite');
CALL drop_column_if_exists('clients', 'date_expiration_piece');
CALL drop_column_if_exists('clients', 'complement_adresse');
CALL drop_column_if_exists('clients', 'pays');
CALL drop_column_if_exists('clients', 'telephone_secondaire');
CALL drop_column_if_exists('clients', 'profession');
CALL drop_column_if_exists('clients', 'situation_familiale');
CALL drop_column_if_exists('clients', 'nombre_enfants');
CALL drop_column_if_exists('clients', 'date_inscription');
CALL drop_column_if_exists('clients', 'date_derniere_modif');
CALL drop_column_if_exists('clients', 'statut');
CALL drop_column_if_exists('clients', 'notation_risque');
CALL drop_column_if_exists('clients', 'idzone');

-- ------------------------------------------------------------------------------
-- 2. Suppression des colonnes inutilisees sur `compte` (6 colonnes)
--    Conserves : idcompte, idtype, solde, numero_compte, pin_code, idclient, idag
-- ------------------------------------------------------------------------------
CALL drop_column_if_exists('compte', 'date_ouverture');
CALL drop_column_if_exists('compte', 'date_derniere_operation');
CALL drop_column_if_exists('compte', 'statut');
CALL drop_column_if_exists('compte', 'idzone');
CALL drop_column_if_exists('compte', 'idguichet');
CALL drop_column_if_exists('compte', 'idinst');

-- ------------------------------------------------------------------------------
-- 3. Suppression des colonnes inutilisees sur `user` (11 colonnes)
--    Conserves : iduser, idag, nom, prenom, email, login, password
-- ------------------------------------------------------------------------------
CALL drop_column_if_exists('user', 'telephone');
CALL drop_column_if_exists('user', 'adresse');
CALL drop_column_if_exists('user', 'date_naissance');
CALL drop_column_if_exists('user', 'date_inscription');
CALL drop_column_if_exists('user', 'statut');
CALL drop_column_if_exists('user', 'profil_user');
CALL drop_column_if_exists('user', 'idprofil');
CALL drop_column_if_exists('user', 'idcompagnie');
CALL drop_column_if_exists('user', 'etatuser');
CALL drop_column_if_exists('user', 'ipadress');
CALL drop_column_if_exists('user', 'idinst');

-- ------------------------------------------------------------------------------
-- 4. Suppression des colonnes inutilisees sur `transaction` (1 colonne)
-- ------------------------------------------------------------------------------
CALL drop_column_if_exists('transaction', 'idoperation');

-- ------------------------------------------------------------------------------
-- 5. Creation des index manquants pour accelerer authentification & requetes
-- ------------------------------------------------------------------------------
CALL create_index_if_missing('clients', 'idx_clients_email', 'INDEX `idx_clients_email` (`email`)');
CALL create_index_if_missing('clients', 'idx_clients_telephone', 'INDEX `idx_clients_telephone` (`telephone_principal`)');
CALL create_index_if_missing('transaction', 'idx_transaction_validation_date', 'INDEX `idx_transaction_validation_date` (`statut_validation`, `date_transaction`)');
CALL create_index_if_missing('transaction', 'idx_transaction_compte_date', 'INDEX `idx_transaction_compte_date` (`idcompte`, `date_transaction`)');
CALL create_index_if_missing('notification', 'idx_notification_client_lu_date', 'INDEX `idx_notification_client_lu_date` (`idclient`, `lu`, `date_creation`)');
CALL create_index_if_missing('typecompte', 'idx_typecompte_mobile_sync', 'INDEX `idx_typecompte_mobile_sync` (`mobile_sync_enabled`)');

-- ------------------------------------------------------------------------------
-- 6. Nettoyage des procedures et compactage des tables modifiees
-- ------------------------------------------------------------------------------
DROP PROCEDURE IF EXISTS drop_fk_for_column_if_exists;
DROP PROCEDURE IF EXISTS drop_index_if_exists;
DROP PROCEDURE IF EXISTS drop_column_if_exists;
DROP PROCEDURE IF EXISTS create_index_if_missing;

OPTIMIZE TABLE `clients`, `compte`, `user`, `transaction`, `notification`, `typecompte`;

-- ------------------------------------------------------------------------------
-- 7. OPTIONNEL (decommenter uniquement si l'ecran admin/settings/apps est retire)
-- DROP TABLE IF EXISTS `app`;
-- ------------------------------------------------------------------------------
