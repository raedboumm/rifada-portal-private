-- D-158: placeholder addresses move to the code-name-free domain `no-email.invalid`.
UPDATE `users`
SET `email` = CONCAT(SUBSTRING_INDEX(`email`, '@', 1), '@no-email.invalid')
WHERE `email` LIKE '%@no-email.rifada.invalid';
