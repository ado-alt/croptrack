CREATE TABLE users (
  id INT AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(100) NOT NULL,
  email VARCHAR(120) NOT NULL UNIQUE,
  password_hash VARCHAR(255) NOT NULL,
  role ENUM('farmer','officer') DEFAULT 'farmer',
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP

);

CREATE TABLE fields (
  id INT AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(50) NOT NULL,
  user_id INT NULL,
  moisture_min TINYINT DEFAULT 30,
  temp_max TINYINT DEFAULT 34,
  INDEX (user_id),
  CONSTRAINT fk_fields_user
    FOREIGN KEY (user_id) REFERENCES users(id)
);

CREATE TABLE sensor_readings (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  field_id INT NOT NULL,
  moisture DECIMAL(5,2) NOT NULL,
  temperature DECIMAL(4,1) NOT NULL,
  read_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  INDEX (field_id, read_at),
  FOREIGN KEY (field_id) REFERENCES fields(id)
);

CREATE TABLE crops (
  id INT AUTO_INCREMENT PRIMARY KEY,
  field_id INT NOT NULL,
  crop_type VARCHAR(60) NOT NULL,
  planting_date DATE NOT NULL,
  harvest_date DATE NULL,
  FOREIGN KEY (field_id) REFERENCES fields(id)
);

CREATE TABLE farm_inputs (
  id INT AUTO_INCREMENT PRIMARY KEY,
  field_id INT NOT NULL,
  input_date DATE NOT NULL,
  type ENUM('seed','fertilizer','pesticide') NOT NULL,
  item VARCHAR(100) NOT NULL,
  amount VARCHAR(40) NOT NULL,
  FOREIGN KEY (field_id) REFERENCES fields(id)
);

INSERT INTO fields (name) VALUES ('Field A'), ('Field B'), ('Field C');
